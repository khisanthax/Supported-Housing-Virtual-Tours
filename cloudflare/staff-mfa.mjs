// RFC 4226 / 6238. All factor operations run inside the same private SQLite
// Durable Object. Only the random wrapping key lives there. D1 owns all CAS state.
import {createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (status,message) => { throw Object.assign(Error(message),{status}); };
const stale = () => fail(409,'This step has expired or the account changed. Start again.');
const invalid = () => fail(400,'Check the code. If you used it already, wait for a new one. Check your phone clock.');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(bytes) {
  let text='', bits=0, buffer=0;
  for(const b of bytes) {
    buffer=(buffer<<8)|b;
    bits+=8;
    while(bits>=5) text+=alphabet[(buffer>>>(bits-=5))&31];
  }
  return text;
}
export function totp(seed,step) {
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac=createHmac('sha1',seed).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
}
function check(seed,code,last) {
  const current=Math.floor(Date.now()/30000);
  if(!/^[0-9]{6}$/.test(code)) invalid();
  let match=-1;
  for(const step of [current-1,current,current+1]){
    if(timingSafeEqual(Buffer.from(totp(seed,step)),Buffer.from(code))) match=step;
  }
  if(match<=last) invalid();
  return match;
}
function seal(key,context,value){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv,cipher.update(Buffer.from(JSON.stringify(value))),cipher.final(),cipher.getAuthTag()]).toString('base64url');
}
function open(key,context,text){
  try{
    const bytes=Buffer.from(text,'base64url');
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(bytes.subarray(-16));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString());
  }catch{fail(503,'This sign-in cannot be verified. Contact the site owner.');}
}
function codes(count){
  return Array.from({length:count},()=>randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
}
const normalize = value=>value.replace(/[\s-]/g,'').toUpperCase();
const fingerprint = value=>digest('lt360-recovery-v1:'+normalize(value));

export function factors({db,one,stmt,throttle,output,sessionReply,staffTokenHash,keyForSite,site}){
  const lookup=username=>one(`SELECT a.username,a.disabled,a.revision,a.role,a.password_verifier, EXISTS(SELECT 1 FROM factor_rules WHERE name=a.username) individual,
    f.sealed,f.last_step,f.codes,f.stamp, EXISTS(SELECT 1 FROM factor_rules WHERE name IN ('*',a.username)) required
    FROM staff_accounts a LEFT JOIN staff_factors f USING(username) WHERE a.username=?`,username);
  const active=a=>!!(a.sealed||a.required||a.role==='administrator');
  const context=a=>JSON.stringify(['leveltwo360',site,a.username]);
  async function ticket(data,until) {
    const token=random(),expiry=Math.min(Date.now()+300000,until??Infinity);
    const key=await keyForSite();
    await db.batch([stmt('DELETE FROM factor_tickets WHERE expires<=?',Date.now()),
      stmt('INSERT INTO factor_tickets VALUES(?,?,?)',digest(token),expiry,seal(key,site+token,data))]);
    return token;
  }
  async function challenge(a,options={}) {
    const enroll=!a.sealed||options.replace;
    const seed=enroll?randomBytes(20):null;
    const token=await ticket({...options,username:a.username,revision:a.revision,stamp:a.stamp,
      seed:seed?.toString('hex')},options.until);
    return output({mfaRequired:true,ticket:token,username:a.username,
      ...(seed?{setup:base32(seed)}:{})},202);
  }
  async function begin(username,revision,nextPassword,until){
    const a=await lookup(username);
    if(!a||a.disabled||a.revision!==revision) stale();
    if(until && Date.now()>=until)fail(401,'This temporary password expired. Ask an Administrator for a new one.');
    if(!active(a)) return null;
    // A restored account must not be claimable with a password from the archive.
    if(a.individual && !a.sealed && !a.password_verifier.startsWith('recover-v1$'))
      fail(403,'Ask for a verified authenticator reset. If you are the only Administrator, ask your site owner.');
    return challenge(a,{nextPassword,until});
  }
  // Updating the random stamp consumes the previous state. A second login
  // cannot spend the same step or recovery code, even with a different ticket.
  async function finish(input,identify){
    const {ticket:token}=input;
    if(typeof token!=='string'||!/^[\w-]{43}$/.test(token)) stale();
    const id=digest(token);
    const row=await one('SELECT * FROM factor_tickets WHERE digest=? AND expires>?',id,Date.now());
    if(!row) stale();
    const key=await keyForSite();
    const t=open(key,site+token,row.payload);
    if(t.refill) stale();
    const a=await lookup(t.username);
    if(!a||a.disabled||a.revision!==t.revision||a.stamp!==t.stamp) stale();
    identify(a.username);
    if(t.session && t.session!==staffTokenHash) stale();
    await throttle('factor-proof',a.username);
    const code=typeof input.code==='string'?input.code.trim():'';
    let issued=[],step=a.last_step??-1,hashes=JSON.parse(a.codes||'[]');
    const recovered=!t.seed && /^[A-F0-9]{32}$/.test(normalize(code));
    if(recovered){
      const proof=Buffer.from(fingerprint(code),'hex');
      const index=hashes.findIndex(h=>timingSafeEqual(proof,Buffer.from(h,'hex')));
      if(index<0)invalid();
      hashes.splice(index,1);
    }else step=check(Buffer.from(t.seed||open(key,context(a),a.sealed),'hex'),code,t.seed?-1:step);
    if(t.seed){
      issued=codes(8);
      hashes=issued.map(fingerprint);
    }
    const session=random(),sessionHash=digest(session),now=Date.now(),stamp=random();
    const rotate=!!(t.nextPassword||recovered||t.seed);
    const saved=t.seed?seal(key,context(a),t.seed):a.sealed;
    const batch=[
      stmt(`DELETE FROM factor_tickets WHERE digest=? AND expires>? AND
        EXISTS(SELECT 1 FROM staff_accounts WHERE username=? AND revision=? AND disabled=0)
        AND (SELECT stamp FROM staff_factors WHERE username=?) IS ?
        AND (?='' OR EXISTS(SELECT 1 FROM staff_sessions WHERE token=? AND expires>?))`,
        id,now,a.username,a.revision,a.username,a.stamp,t.session||'',t.session||'',now),
      stmt(`INSERT INTO staff_factors SELECT ?,?,?,?,? WHERE changes()=1
        ON CONFLICT(username) DO UPDATE SET sealed=excluded.sealed,last_step=excluded.last_step,
        codes=excluded.codes,stamp=excluded.stamp`,a.username,saved,step,JSON.stringify(hashes),stamp),
      stmt(`UPDATE staff_accounts SET password_verifier=?,revision=revision+? WHERE username=? AND changes()=1`,
        t.nextPassword||a.password_verifier,Number(rotate),a.username),
      stmt('INSERT INTO factor_sessions SELECT ? WHERE changes()=1',sessionHash),
      stmt('INSERT INTO staff_sessions SELECT ?,username,revision,? FROM staff_accounts WHERE username=? AND changes()=1',
        sessionHash,now+3600000,a.username),
      stmt(`INSERT OR IGNORE INTO factor_rules SELECT ? WHERE EXISTS(SELECT 1 FROM factor_sessions WHERE token=?)`,a.username,sessionHash),
      stmt(`DELETE FROM staff_sessions WHERE (expires<=? OR token=? OR (username=? AND revision<?))
        AND EXISTS(SELECT 1 FROM factor_sessions WHERE token=?)`,now,staffTokenHash,a.username,a.revision+Number(rotate),sessionHash)
    ];
    let refill;
    if(recovered){
      refill=random();
      batch.push(stmt('INSERT INTO factor_tickets SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM factor_sessions WHERE token=?)',
        digest(refill),now+300000,seal(key,site+refill,{refill:true,stamp,session:sessionHash}),sessionHash));
    }
    const suggestAdmin=!!t.seed&&a.role==='administrator'&&!(await one(`SELECT 1 FROM staff_accounts JOIN staff_factors USING(username)
        WHERE role='administrator' AND username<>? AND disabled=0 AND password_verifier GLOB 'scrypt-v1$*' LIMIT 1`,a.username));
    const result=await db.batch(batch);
    if(!result[4].meta.changes)stale();
    return sessionReply(session,{ok:true,issued,remaining:hashes.length,refill,suggestAdmin});
  }

  async function current(user) {
    const a=await lookup(user.username);
    if(!a||a.disabled||a.revision!==user.revision) stale();
    return a;
  }
  async function info(user){
    const a=await current(user);
    return output({enabled:!!a.sealed,remaining:JSON.parse(a.codes||'[]').length});
  }
  // Require a fresh authenticator step for sensitive actions. A logged-in
  // browser by itself may not replace a factor or recreate the recovery set.
  async function prove(a,code){
    await throttle('factor-proof',a.username);
    if(!a.sealed || typeof code!=='string')invalid();
    return check(Buffer.from(open(await keyForSite(),context(a),a.sealed),'hex'),code.trim(),a.last_step);
  }
  function advance(a,step,stamp,hashes) {
    return stmt(`UPDATE staff_factors SET stamp=?,last_step=?,codes=? WHERE username=? AND stamp=?
      AND EXISTS(SELECT 1 FROM staff_sessions JOIN staff_accounts USING(username)
        WHERE token=? AND username=? AND staff_sessions.revision=staff_accounts.revision
        AND staff_accounts.revision=? AND disabled=0 AND expires>?)`,
      stamp,step,hashes,a.username,a.stamp,staffTokenHash,a.username,a.revision,Date.now());
  }
  async function settings(user,input,verifyPassword){
    const a=await current(user);
    const {action,code,refill}=input;
    if(!a.sealed){
      if(action!=='enroll')stale();
      await verifyPassword(a);
      return challenge(a,{session:staffTokenHash});
    }
    let step;
    if(refill && (typeof refill!=='string'||!/^[\w-]{43}$/.test(refill)))stale();
    if(refill && (action==='add'||action==='replace')){
      const row=await one('SELECT payload FROM factor_tickets WHERE digest=? AND expires>?',digest(refill),Date.now());
      if(!row) stale();
      const grant=open(await keyForSite(),site+refill,row.payload);
      if(!grant.refill||grant.session!==staffTokenHash||a.stamp!==grant.stamp) stale();
      step=a.last_step;
    }else{
      await verifyPassword(a);
      step=await prove(a,code);
    }
    const stamp=random();
    let issued=[],hashes=JSON.parse(a.codes);
    if(action==='batch'){
      issued=codes(8);
      hashes=issued.map(fingerprint);
    }else if(action==='add'){
      if(hashes.length>=8)fail(400,'All eight codes are still available.');
      issued=codes(1);
      hashes.push(fingerprint(issued[0]));
    }else if(action!=='replace')fail(400,'Choose a security action.');
    if(!(await advance(a,step,stamp,JSON.stringify(hashes)).run()).meta.changes)stale();
    if(action==='replace')return challenge({...a,stamp},{session:staffTokenHash,replace:true});
    return output({issued,remaining:hashes.length});
  }
  async function administer(user,input,update){
    if(user.role!=='administrator')fail(403,'Administrator required.');
    const a=await current(user);
    const step=await prove(a,input.code);
    const result=await db.batch([advance(a,step,random(),a.codes),update]);
    if(!result[0].meta.changes)stale();
    return result[1];
  }
  return {begin,finish,info,settings,administer};
}
