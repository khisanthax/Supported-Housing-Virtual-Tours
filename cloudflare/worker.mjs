import {factors} from './staff-mfa.mjs';
import {cleanJpeg} from '../dist/photo-privacy.js';
import {cleanTour} from '../dist/private-tour.js';
import {release} from './release.mjs';
import {officialRequest} from './official-installation.mjs';
import {createDiagnostic,storeDiagnostic,diagnosticQuery,validateClientEvents,newTrace,tracePattern} from './diagnostics.mjs';
import { uploadsApi } from './uploads-api.mjs';
import { assertAdditiveUpload } from '../dist/uploads-data.js';
import {activityEnvelope,recordActivity} from './activity-audit.mjs';
import {authorize,defaultPermissions,effectivePermission,PERMISSIONS,ROLES} from './access-policy.mjs';
import {validatePolicy,createPolicyStore} from './policy-store.mjs';
import {enforceStaffRequest,visibleApartments,visibleInvitations} from './staff-request-policy.mjs';
import {shareExpiration} from './share-expiration.mjs';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import words from './phrase-words.mjs';
import { emailPattern, firebaseRequest, firebaseUidPattern, verifyFirebaseToken } from './firebase-auth.mjs';
import { hashStaffPassword, normalizeUsername, usernamePattern, validNewStaffPassword, verifyStaffPassword } from './staff-password.mjs';
import { inspectJpegBytes, MAX_ROOMS } from '../dist/tour-package.js';
import { validateApartment } from '../dist/tour-data.js';
import { visitorManifest } from '../dist/layout-state.js';
import { publicationView } from '../dist/graph-tour.js';

const idPattern = /^[a-f0-9]{32}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const MAX_JPEG = 4 * 1024 * 1024;
const hour = 3600000;
const draftOnly = Number.MAX_SAFE_INTEGER;
const id = () => randomBytes(16).toString('hex');
const secret = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = (status,message) => { throw Object.assign(new Error(message),{status}); };
const codePattern = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const keyPattern = /^[a-f0-9]{64}$/;
export const guestCodeVerifier = (key, share, salt, code) =>
  'hmac-v1:'+createHmac('sha256',Buffer.from(key,'hex')).update(JSON.stringify([share,salt,code])).digest('hex');
export const normalizePhrase = value => typeof value==='string' && value.length<=100
  ? value.trim().toLowerCase().replace(/[\s-]+/g,'-') : '';
export function generatePhrase(length=3) {
  if (![3,5,7].includes(length)) fail(400,'Choose a 3, 5, or 7 word phrase.');
  return Array.from({length},()=>words[randomInt(words.length)]).join('-');
}
const phraseVerifier = (key,share,salt,phrase) =>
  'phrase-v1:'+guestCodeVerifier(key,share,salt,phrase).slice('hmac-v1:'.length);
function invitationCode(key,share,salt,wordCount) {
  if (wordCount===undefined || wordCount===0) {
    const code=randomBytes(16).toString('base64url');
    return {code,verifier:guestCodeVerifier(key,share,salt,code)};
  }
  const code=generatePhrase(wordCount);
  return {code,verifier:phraseVerifier(key,share,salt,code)};
}
const validPass = (value,min) => typeof value==='string' && value.length>=min && new TextEncoder().encode(value).length<=256;
const headers = {
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
};
function output(value,status=200,extra={}) {
  return Response.json(value,{status,headers:{...headers,...extra}});
}
function cookie(request,name) {
  const token = request.headers.get('Cookie')?.split(';').map(part=>part.trim())
    .find(part=>part.startsWith(name+'='))?.slice(name.length+1);
  return tokenPattern.test(token ?? '') ? hash(token) : '';
}
function setCookie(name,value,seconds,secure) {
  return {'Set-Cookie':`${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`};
}
async function limitedBody(request,max) {
  if (Number(request.headers.get('Content-Length'))>max) fail(413,'Request is too large.');
  const reader=request.body?.getReader();
  if (!reader) fail(400,'Request body is required.');
  const parts=[];
  let size=0;
  while (true) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.byteLength;
    if (size>max) { await reader.cancel(); fail(413,'Request is too large.'); }
    parts.push(value);
  }
  return new Blob(parts);
}
async function json(request,max=131072) {
  if (request.headers.get('Content-Type')?.split(';')[0]!=='application/json') fail(415,'Send JSON.');
  const blob=await limitedBody(request,max);
  try {
    const value=JSON.parse(await blob.text());
    if (!value || Array.isArray(value) || typeof value!=='object') throw new Error();
    return value;
  } catch { fail(400,'Invalid JSON.'); }
}

// The prefix is part of the verifier, so older code cannot accept a temporary
// credential as a permanent login. No new table, cookie or stored bearer token.
const temporaryRecord = /^(?:temp|recover)-v1\$(\d{13})\$(scrypt-v1\$.+)$/;
async function issueTemporary(env,url,diag,reserveHash) {
  await reserveHash();
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group=()=>Array.from({length:5},()=>alphabet[randomInt(alphabet.length)]).join('');
  const temporaryPassword=Array.from({length:6},group).join('-');
  const {verifier}=await derivePassword(env,url,'hash',{password:temporaryPassword},diag);
  const expires=Date.now()+24*hour;
  return {record:'temp-v1$'+expires+'$'+verifier, receipt:{temporaryPassword,expires}};
}

const passwordWorkOrigin='https://staff-password.internal';
async function passwordWork(request) {
  const path=new URL(request.url).pathname;
  if (request.method!=='POST' || !['/hash','/verify'].includes(path)) return output({error:'Not found.'},404);
  const {password,verifier}=await json(request,2048);
  if (path==='/hash') return output({verifier:hashStaffPassword(password)});
  return output({valid:verifyStaffPassword(password,verifier)});
}

async function derivePassword(env,url,operation,data,diag=null) {
  const target=new URL('/'+operation,passwordWorkOrigin);
  const label=url.searchParams.get('acceptance');
  if (label && /^local-kdf-[a-z0-9:-]{1,80}$/.test(label)) target.searchParams.set('acceptance',label);
  const work=()=>env.STAFF_LOGIN.getByName('password-hash-v1').fetch(new Request(target,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  }));
  const response=await(diag?diag.time('password-verification',work):work());
  if (!response.ok) fail(503,'Staff password service is temporarily unavailable.');
  return response.json();
}

function markDiagnosticResource(d,e){if(!d||!idPattern.test(e?.resource??''))return;if(e.action.startsWith('invitation.'))d.share=e.resource;else if(/^(apartment|uploads|backup)\./.test(e.action))d.apartment=e.resource;}
async function handleRequest(request,env,privateStaffOnly=false) {
  const diagPath=new URL(request.url).pathname;
  const diagnostic=env.DIAGNOSTICS_ENABLED==='1'&&(privateStaffOnly||env.TOUR_API_BACKEND!=='durable-object')&&new URL(request.url).origin!==passwordWorkOrigin&&diagPath.startsWith('/api/')&&!/\/api\/staff\/(events|version)/.test(diagPath)?createDiagnostic(request,env):null;
  if(diagnostic){request=new Request(request);request.headers.set('X-Operation-ID',diagnostic.operation);}
  const finish=async(response,error)=>{if(!diagnostic)return response;const d=diagnostic.finish(response.status,error);if((privateStaffOnly||env.TOUR_API_BACKEND!=='durable-object')&&!(request.method==='GET'&&response.ok&&/\/images\//.test(diagPath)&&parseInt(d.span.slice(-2),16)>=26)&&!(diagPath==='/api/staff/diagnostics'&&response.status<400))try{await storeDiagnostic(env.DB.withSession('first-primary'),d);}catch{}const h=new Headers(response.headers);h.set('X-Operation-ID',diagnostic.operation);if(response.status>=400&&!h.has('X-Error-Code'))h.set('X-Error-Code',d.code);return new Response(response.body,{status:response.status,headers:h});};
  const auditEnabled=env.TOUR_UAC==='1'&&new URL(request.url).origin!==passwordWorkOrigin&&(privateStaffOnly||env.TOUR_API_BACKEND!=='durable-object');
  const envelope=auditEnabled?await activityEnvelope(request):null;
  if(diagnostic&&envelope){diagnostic.action=envelope.action;diagnostic.requestedScope=envelope.scope;diagnostic.requestedExpires=envelope.expires;markDiagnosticResource(diagnostic,envelope);if(envelope.action.startsWith('backup'))diagnostic.category='backup';}
  if(envelope?.action==='staff.sign-in'&&envelope.username){try{const table=env.STAFF_AUTH_MODE==='password'?'staff_accounts':'firebase_staff_accounts';const known=await env.DB.withSession('first-primary').prepare('SELECT username FROM '+table+' WHERE username=?').bind(envelope.username).first();if(!known)envelope.username=null;}catch{envelope.username=null;}}
  if(envelope?.sessionHash){const actor=await env.DB.withSession('first-primary').prepare('SELECT a.username FROM staff_sessions s JOIN staff_accounts a USING(username) WHERE s.token=? AND s.revision=a.revision AND a.disabled=0 AND s.expires>?').bind(envelope.sessionHash,Date.now()).first();envelope.actor=actor?.username;}
  try {
    if (privateStaffOnly && env.STAFF_AUTH_MODE==='password' && new URL(request.url).origin===passwordWorkOrigin) {
      return await passwordWork(request);
    }
    const response=await route(request,env,privateStaffOnly,diagnostic,envelope);
    if(envelope?.action==='uploads.save'&&response.ok){const result=await response.clone().json();if(Number.isInteger(result.uploadedCount)&&result.uploadedCount>0&&result.uploadedCount<=12)envelope.action='uploads.saved.'+result.uploadedCount;}
    if(envelope&&diagnostic?.share)envelope.resource??=diagnostic.share;
    if(envelope){if(!envelope.resource&&response.ok&&response.headers.get('Content-Type')?.includes('application/json')){const result=await response.clone().json();if(idPattern.test(result.id??''))envelope.resource=result.id;}markDiagnosticResource(diagnostic,envelope);try{const auditId=await recordActivity(env.DB.withSession('first-primary'),envelope,response.status);if(diagnostic)diagnostic.auditId=auditId;}catch{diagnostic?.mark('database',{status:500});}}
    if(diagnostic&&envelope?.actor)diagnostic.actor=envelope.actor;
    return finish(response);
  }
  catch (error) {
    if(diagnostic&&envelope)diagnostic.actor=envelope.actor??(envelope.action==='staff.sign-in'&&envelope.username?'sign-in:'+envelope.username:diagnostic.actor);
    if(envelope&&diagnostic?.share)envelope.resource??=diagnostic.share;
    markDiagnosticResource(diagnostic,envelope);
    if(envelope)try{const auditId=await recordActivity(env.DB.withSession('first-primary'),envelope,error.status||500);if(diagnostic)diagnostic.auditId=auditId;}catch{}
    if (!error.status) console.error('Request failed',diagnostic?.operation??'untraced',error.diagnosticCode??'UNEXPECTED_FAILURE');
    return finish(output({error:error.status ? error.message : 'The request could not be completed.'},error.status || 500),error);
  }
}

export default {
  fetch(request,env) {
    if (env.OFFICIAL_DEPLOY !== '1') return handleRequest(request,env);
    return officialRequest(request,env,handleRequest,
      password=>derivePassword(env,new URL(request.url),'hash',{password}));
  }
};

export class StaffLogin {
  constructor(_state,env) {
    // A private, persistent wrapping key per installation. Never export it to
    // D1, application backups or the browser. Only the fixed MFA actor uses it.
    let key;
    this.env=env;
    this.factorKey=()=>key??=(async()=>{
      const storage=_state.storage;
      const stored=await storage.get('factor-key-v1');
      if(stored)return Buffer.from(stored,'hex');
      const fresh=randomBytes(32);
      await storage.put('factor-key-v1',fresh.toString('hex'));
      return fresh;
    })().catch(error=>{key=null;throw error;});
  }

  fetch(request) {
    const env={...this.env,factorKey:this.factorKey};
    if (env.OFFICIAL_DEPLOY === '1' && new URL(request.url).origin !== passwordWorkOrigin)
      return officialRequest(request,env,(r,e)=>handleRequest(r,e,true),null,true);
    return handleRequest(request,env,true);
  }
}

async function route(request,env,privateStaffOnly,diag=null,envelope=null) {
  const url=new URL(request.url);
  const local = env.LOCAL_SYNTHETIC_ONLY==='1' && ['localhost','127.0.0.1'].includes(url.hostname);
  const pilot = env.SYNTHETIC_EDGE_PILOT==='1' && url.protocol==='https:' &&
    url.origin===env.PILOT_ORIGIN && url.hostname.endsWith('.workers.dev');
  const installed=env.INSTALLATION_MODE==='agency'&&env.INSTALLATION_ID&&url.protocol==='https:'&&url.origin===env.APP_ORIGIN;
  if (!local && !pilot && !installed) fail(403,'Synthetic pilot only.');
  if (!keyPattern.test(env.GUEST_CODE_KEY ?? '')) fail(503,'Guest access is unavailable.');
  const path=url.pathname;
  const method=request.method;
  if (method!=='GET' && request.headers.get('Origin')!==url.origin) fail(403,'Invalid request origin.');
  const passwordAccounts=env.STAFF_AUTH_MODE==='password';
  const individualAccounts=passwordAccounts || env.STAFF_ACCOUNTS==='1';
  const namedLogin=individualAccounts && method==='POST' && path==='/api/staff/sign-in';
  const staffDashboard=individualAccounts && method==='GET' && path==='/api/staff/dashboard';
  const accountList=passwordAccounts && method==='GET' && path==='/api/staff/accounts';
  const credentialMutation=passwordAccounts && path==='/api/staff/accounts' && ['POST','PATCH'].includes(method);
  const selfChange=passwordAccounts && method==='POST' && path==='/api/staff/change-password';
  const factorRoute=passwordAccounts && (namedLogin || path==='/api/staff/mfa' || (credentialMutation && method==='PATCH'));
  const privateStaffRoute=factorRoute || selfChange || namedLogin || staffDashboard || accountList || credentialMutation;
  const privateTourRoute=env.TOUR_API_BACKEND==='durable-object' &&
    (/^\/api\/(staff|guest)\//.test(path) || /^\/guest\/tour\//.test(path));
  if (privateStaffOnly && !privateStaffRoute && !privateTourRoute) fail(404,'Not found.');
  if(!privateStaffOnly && factorRoute){
    if(!env.STAFF_LOGIN) fail(503,'Staff service is temporarily unavailable.');
    const forwarded=new Request(request);
    forwarded.headers.set('X-Staff-Login-Client',request.headers.get('CF-Connecting-IP') || 'local');
    return env.STAFF_LOGIN.getByName('staff-mfa-v1').fetch(forwarded);
  }
  if (!privateStaffOnly && privateTourRoute) {
    if (!env.STAFF_LOGIN) fail(503,'Tour service is temporarily unavailable.');
    const forwarded=new Request(request);
    // Only ingress supplies this identity; callers cannot choose distributed rate buckets.
    forwarded.headers.set('X-Staff-Login-Client',request.headers.get('CF-Connecting-IP') || 'local');
    return env.STAFF_LOGIN.getByName(env.TOUR_UAC==='1'?'tour-api-uac-v2':'tour-api-v3').fetch(forwarded);
  }
  if (!privateStaffOnly && privateStaffRoute && (passwordAccounts || env.STAFF_LOGIN_BACKEND==='durable-object')) {
    if (!env.STAFF_LOGIN) fail(503,'Staff service is temporarily unavailable.');
    if (staffDashboard || accountList) {
      // A fresh instance avoids dispatching an added route to an actor still running older code.
      return env.STAFF_LOGIN.getByName(passwordAccounts?'password-dashboard-v2':'staff-dashboard').fetch(request);
    }
    const forwarded=new Request(request);
    forwarded.headers.set('X-Staff-Login-Client',request.headers.get('CF-Connecting-IP') || 'local');
    return env.STAFF_LOGIN.getByName(passwordAccounts?'password-credentials-v5':'staff-login').fetch(forwarded);
  }
  const db=env.DB.withSession('first-primary');
  const stmt=(sql,...args)=>db.prepare(sql).bind(...args);
  const measured=work=>diag?diag.time('database',work):work();
  const one=(sql,...args)=>measured(()=>stmt(sql,...args).first());
  const all=async (sql,...args)=>(await measured(()=>stmt(sql,...args).all())).results;
  const run=(sql,...args)=>measured(()=>stmt(sql,...args).run());
  const now=Date.now();
  const staffAccountTable=passwordAccounts?'staff_accounts':'firebase_staff_accounts';
  const staffSessionTable=passwordAccounts?'staff_sessions':'firebase_staff_sessions';
  const namedCookie=passwordAccounts?'__Host-sht_staff':'kv_firebase_staff';
  const staffCookie=individualAccounts?namedCookie:'kv_staff';
  const staffCredential=individualAccounts ? request.headers.get('Cookie')?.split(';').map(part=>part.trim())
    .find(part=>part.startsWith(namedCookie+'='))?.slice(namedCookie.length+1) ?? '' : '';
  const opaqueStaffCookie=tokenPattern.test(staffCredential);
  const legacyStaffCookie=!passwordAccounts && staffCredential.length<=3544 && staffCredential[43]==='~' &&
    tokenPattern.test(staffCredential.slice(0,43));
  const staffTokenHash=opaqueStaffCookie || legacyStaffCookie ? hash(staffCredential) : '';
  const firebaseReady=env.FIREBASE_PROJECT_ID && env.FIREBASE_AUTH_API_KEY;
  const staff=async()=>{
    if (!individualAccounts) return one('SELECT token FROM sessions WHERE token=? AND share IS NULL AND expires>?',cookie(request,'kv_staff'),now);
    if (!staffTokenHash || (!passwordAccounts && !firebaseReady)) return null;
    const account=await one(`SELECT a.username,a.role,a.revision${passwordAccounts?'':',a.firebase_uid'} FROM ${staffSessionTable} s
      JOIN ${staffAccountTable} a USING(username)
      WHERE s.token=? AND s.expires>? AND a.disabled=0 AND s.revision=a.revision
        ${passwordAccounts?`AND a.password_verifier GLOB 'scrypt-v1$*'
        AND (EXISTS(SELECT 1 FROM factor_sessions WHERE token=s.token)
          OR (a.role='editor' AND NOT EXISTS(SELECT 1 FROM factor_rules WHERE name IN ('*',a.username))
           AND NOT EXISTS(SELECT 1 FROM staff_factors WHERE username=a.username)))`:''}`,staffTokenHash,now);
    if (!account || opaqueStaffCookie) return account;
    // Existing JWT-bearing sessions retain their original validation until they expire.
    const claims=await verifyFirebaseToken(staffCredential.slice(44),env.FIREBASE_PROJECT_ID,Date.now());
    return claims?.sub===account.firebase_uid ? account : null;
  };
  const guest=()=>one(`SELECT s.id FROM sessions g JOIN shares s ON s.id=g.share
    WHERE g.token=? AND g.expires>? AND s.expires>? AND s.revoked IS NULL AND s.revision=g.revision`,cookie(request,'kv_guest'),now,now);
  const requireStaff=async()=>{
    diag?.mark('authorization');
    const account=await staff();
    if(account&&diag)diag.actor=account.username;
    if(!account&&diag&&staffTokenHash){const prior=await one(`SELECT s.expires,a.disabled FROM ${staffSessionTable} s JOIN ${staffAccountTable} a USING(username) WHERE s.token=?`,staffTokenHash);if(prior&&(prior.expires<=now||prior.disabled))throw Object.assign(Error('Staff sign-in required.'),{status:401,diagnosticCode:prior.disabled?'ACCOUNT_DISABLED':'SESSION_EXPIRED'});}
    if (!account) fail(401,'Staff sign-in required.');
    return account;
  };
  const requireGuest=async()=>{
    const session=await guest();
    if (!session) fail(401,'Reopen the guest link and enter its access code.');
    if(diag){diag.share=session.id;diag.mark('authorization');}return session.id;
  };
  const current=(apartment,published=false)=>one(
    'SELECT * FROM versions WHERE apartment=?'+(published?' AND available<=?':'')+' ORDER BY seq DESC LIMIT 1',
    ...[apartment,...(published?[now]:[])]
  );
  const minute=Math.floor(now/60000);
  const client=request.headers.get(privateStaffOnly?'X-Staff-Login-Client':'CF-Connecting-IP') || 'local';
  const attemptSql=`INSERT INTO attempts VALUES(?,1) ON CONFLICT(bucket)
    DO UPDATE SET count=count+1 WHERE count<8 RETURNING count`;
  const attemptBucket=(scope,identity=client)=>minute+':'+hash(scope+':'+identity);
  async function throttle(scope, identity) {
    const count=await one(attemptSql,attemptBucket(scope,identity));
    if (!count) fail(429,'Too many attempts. Try again in a minute.');
    if (!identity) await run('DELETE FROM attempts WHERE bucket<?',String(minute-2)+':');
  }
  async function asset(path) {
    const target=new URL(path,url);
    const response=await env.ASSETS.fetch(new Request(target,{redirect:'manual'}));
    const safe=new Headers(response.headers);
    for (const [key,value] of Object.entries(headers)) safe.set(key,value);
    return new Response(response.body,{status:response.status,headers:safe});
  }
  async function session(name,share,revision,expires) {
    const token=secret();
    await db.batch([
      stmt('DELETE FROM sessions WHERE expires<=? OR token=?',now,cookie(request,name)),
      stmt('INSERT INTO sessions VALUES(?,?,?,?)',hash(token),expires,share,revision)
    ]);
    return output({ok:true},200,setCookie(name,token,Math.ceil((expires-now)/1000),url.protocol==='https:'));
  }
  if (method==='GET' && path==='/') return Response.redirect(new URL('/staff',url),302);
  if (method==='GET' && path==='/staff') return asset(await staff()?'/sharing/gallery.html':'/sharing/staff-login.html');
  if (method==='GET' && path==='/staff/guest-links') { if(!await staff()) return new Response(null,{status:303,headers:{...headers,Location:'/staff'}}); if(env.TOUR_UAC==='1'){const p=await createPolicyStore(db).principal(await staff());if(!effectivePermission(p,'invitation.view').allowed&&!effectivePermission(p,'invitation.create').allowed)fail(403,'Invitation access denied.');} return asset('/sharing/staff.html'); }
  if(method==='GET'&&['/staff/migration','/staff/help'].includes(path)){const a=await staff();if(!a)return new Response(null,{status:303,headers:{...headers,Location:'/staff'}});if(path==='/staff/migration'){const p=await createPolicyStore(db).principal(a);for(const key of ['backup.import','apartment.create','image.upload'])if(!effectivePermission(p,key).allowed)fail(403,'Import permission required.');}return asset(path==='/staff/migration'?'/sharing/migration.html':'/sharing/help.html');}
  if(method==='GET'&&path==='/staff/uploads'){if(!await staff())return new Response(null,{status:303,headers:{...headers,Location:'/staff'}});if(env.TOUR_UAC!=='1')fail(404,'Not found.');return asset('/sharing/uploads.html');}
  if(method==='GET'&&['/staff/diagnostics','/staff/uac','/sharing/uac.js','/sharing/uac.css'].includes(path)){
    const a=await staff();if(!a){if(path==='/staff/diagnostics')return new Response(null,{status:303,headers:{...headers,Location:'/staff'}});fail(401,'Staff sign-in required.');}if(env.TOUR_UAC!=='1'||a.role!=='administrator')fail(403,'Administrator access required.');return asset(path==='/staff/uac'?'/sharing/uac.html':path==='/staff/diagnostics'?'/sharing/diagnostics.html':path);
  }
  if (method==='GET' && path==='/api/staff/sign-in-mode') return output({individualAccounts,passwordAccounts});
  if (method==='GET' && (path==='/staff/accounts' || path==='/sharing/staff-accounts.js')) {
    const account=await staff();
    if (!account && path==='/staff/accounts') return new Response(null,{status:303,headers:{...headers,Location:'/staff'}});
    if (!account) fail(401,'Staff sign-in required.');
    if (account.role!=='administrator') fail(403,'Administrator access required.');
    return asset(path==='/staff/accounts'?'/sharing/staff-accounts.html':path);
  }
  if (method==='GET' && ['/staff/editor/','/staff/editor/index.html'].includes(path) && !await staff()) {
    return new Response(null,{status:303,headers:{...headers,Location:'/staff'}});
  }
  if(env.TOUR_UAC==='1'&&method==='GET'&&['/staff/editor/','/staff/editor/index.html','/staff/editor/legacy.html'].includes(path)){
    const a=await requireStaff(),p=await createPolicyStore(db).principal(a),apartment=url.searchParams.get('apartment');
    const action=url.searchParams.has('new')?'apartment.create':url.searchParams.has('view')?'apartment.view':'apartment.edit';
    const result=authorize(p,action,apartment?{id:apartment}:undefined);if(!result.allowed)fail(403,'This editor operation is not permitted.');
  }
  if (method==='GET' && path==='/guest') return asset('/sharing/guest.html');
  if (method==='GET' && /^\/offline\/(?:app\.webmanifest|sw\.js|offline(?:-store)?\.js|offline\.css|icon-(?:192|512)\.png|styles\.css|app\.js|tour-data\.js|room-grid\.js|builder-data\.js|graph-tour\.js|layout-state\.js|vendor\/marzipano\.js)?$/.test(path)) {
    return asset(path==='/offline/'?'/offline/index.html':path);
  }
  if (method==='GET' && /^\/sharing\/(sharing\.css|guest\.js|request-recovery\.js|staff-login\.js|qr\.js|factor-ui\.js)$/.test(path)) return asset(path);
  if (method==='GET' && ['/sharing/diagnostics.js','/sharing/migration.js','/sharing/uploads.js','/sharing/uploads.css','/sharing/gallery.js','/sharing/qr.js','/sharing/sharing-gallery.css','/sharing/access-ui.js'].includes(path)) { await requireStaff(); return asset(path); }
  if (method==='GET' && (/^\/sharing\/(staff|worker-import)\.js$/.test(path) || path.startsWith('/staff/editor/'))) {
    await requireStaff();
    return asset(path==='/staff/editor/' ? path+(url.searchParams.has('legacy')?'legacy.html':'index.html') : path);
  }
  if (method==='GET' && /^\/viewer\/(styles\.css|app\.js|tour-data\.js|room-grid\.js|builder-data\.js|graph-tour\.js|layout-state\.js|vendor\/marzipano\.js)$/.test(path)) {
    await requireGuest();
    return asset(path);
  }
  const mfa=passwordAccounts?factors({db,one,stmt,output,throttle,staffTokenHash,
    keyForSite:env.factorKey,site:env.INSTALLATION_ID||url.origin,
    sessionReply:(token,data)=>output(data,200,setCookie(staffCookie,token,3600,true))}):null;
  const hashBucket=()=>attemptBucket('password-staff-global','all');
  async function reserveHash() {
    const slot=await one(attemptSql.replace('count<8','count<32'),hashBucket());
    if(!slot)fail(429,'Too many attempts. Try again in a minute.');
  }
  async function requireCurrentSchema() {
    if(!env.SCHEMA_REQUIRED)return;
    let schema;
    try { schema=await one('SELECT COUNT(*) n FROM app_migrations HAVING COUNT(*)=? AND MAX(version)=? AND MIN(version)=1',Number(env.SCHEMA_REQUIRED),Number(env.SCHEMA_REQUIRED)); } catch {}
    if(!schema)throw Object.assign(Error('Database upgrade is required before writing.'),{status:503,diagnosticCode:'SCHEMA_UPGRADE_REQUIRED'});
  }
  if (selfChange || (method==='POST' && path==='/api/staff/sign-in')) {
    if (individualAccounts) {
      const current=selfChange ? await requireStaff() : null;
      if (selfChange && env.TOUR_UAC==='1') {
        await enforceStaffRequest(await createPolicyStore(db).principal(current),method,path);
      }
      const input=await json(request,6144);
      if(namedLogin && mfa && input.ticket){
        await requireCurrentSchema();
        return mfa.finish(input,username=>{if(envelope)envelope.username=username;});
      }
      if(selfChange && 'username' in input)fail(400,'Change only your own password.');
      const username=current?.username ?? normalizeUsername(input.username);
      const throttleScope=passwordAccounts?'password-staff':'staff';
      if (!passwordAccounts && !firebaseReady) fail(503,'Staff sign-in has not been configured.');
      if (!usernamePattern.test(username) || !validPass(input.password,1)) {
        if (!passwordAccounts) await throttle(throttleScope);
        fail(401,'Sign-in failed.');
      }
      const nextAttempt=attemptSql.replace('VALUES(?,1)','SELECT ?,1 WHERE changes()>0');
      const accountFields=passwordAccounts?'password_verifier':'firebase_uid,email';
      const usernameBucket=attemptBucket(throttleScope+'-account',username);
      const globalBucket=passwordAccounts?hashBucket():'';
      const ipAttempt=passwordAccounts
        ? stmt(attemptSql.replace('VALUES(?,1)',`SELECT ?,1 WHERE NOT EXISTS (
            SELECT 1 FROM attempts WHERE (bucket=? AND count>=8) OR (bucket=? AND count>=32)
          )`),attemptBucket(throttleScope),usernameBucket,globalBucket)
        : stmt(attemptSql,attemptBucket(throttleScope));
      const limits=[
        ipAttempt,
        stmt(nextAttempt,usernameBucket)
      ];
      if (passwordAccounts) limits.push(stmt(nextAttempt.replace('count<8','count<32'),globalBucket));
      const results=await db.batch([
        ...limits,
        stmt(`SELECT ${accountFields},disabled,revision FROM ${staffAccountTable} WHERE username=?`,username),
        stmt('DELETE FROM attempts WHERE bucket<?',String(minute-2)+':')
      ]);
      if (results.slice(0,limits.length).some(limit=>!limit.results.length)) fail(429,'Too many attempts. Try again in a minute.');
      const account=results[limits.length].results[0];
      let expires;
      if (passwordAccounts) {
        const pending=temporaryRecord.exec(account?.password_verifier);
        const verifier=pending?.[2] ?? account?.password_verifier;
        const {valid}=await derivePassword(env,url,'verify',{password:input.password,verifier},diag);
        if (!valid || !account || account.disabled) fail(401,selfChange?'Check your current password.':'Sign-in failed.');
        if (current && current.revision!==account.revision) fail(401,'Sign in again.');
        const expired='This temporary password expired. Ask an Administrator for a new one.';
        if (pending && Date.now()>=Number(pending[1])) fail(401,expired);
        const changing=selfChange || 'newPassword' in input || 'confirmation' in input;
        // A challenge never creates a session. A retry must still prove the same
        // temporary password and pass the normal distributed login limits.
        if (pending && !changing) return output({changeRequired:true},202);
        if (changing) {
          if (!selfChange && !pending) fail(409,'Sign in with your current password first.');
          if (!validNewStaffPassword(input.newPassword)) fail(400,'Use at least 15 characters and at most 256 bytes.');
          if (input.newPassword!==input.confirmation) fail(400,'The two new passwords do not match.');
          if (input.newPassword===input.password || /^(?:[A-HJ-NP-Z2-9]{5}-){5}[A-HJ-NP-Z2-9]{5}$/i.test(input.newPassword.trim()))
            fail(400,'Choose a different password. Do not use a temporary password.');
          await requireCurrentSchema();
          // Charge the second derivation to the same global work budget.
          await reserveHash();
          const next=await derivePassword(env,url,'hash',{password:input.newPassword},diag);
          if(pending){
            const challenge=await mfa.begin(username,account.revision,next.verifier,Number(pending[1]));
            if(challenge)return challenge;
          }
          const at=Date.now();
          if (pending && at>=Number(pending[1])) fail(401,expired);
          const token=secret();
          // Compare the revision after hashing. An intervening reset, logout,
          // disable, role change or competing completion must win over stale input.
          const guard=selfChange?'AND EXISTS(SELECT 1 FROM staff_sessions WHERE token=? AND username=? AND revision=? AND expires>?)':'';
          const result=await db.batch([
            stmt(`UPDATE staff_accounts SET password_verifier=?,revision=revision+1
              WHERE username=? AND disabled=0 AND revision=? AND password_verifier=? ${guard}`,
              next.verifier,username,account.revision,account.password_verifier,
              ...(selfChange?[staffTokenHash,username,current.revision,at]:[])),
            ...(selfChange && await one('SELECT 1 FROM factor_sessions WHERE token=?',staffTokenHash)
              ? [stmt('INSERT INTO factor_sessions SELECT ? WHERE changes()=1',hash(token))]:[]),
            stmt(`INSERT INTO staff_sessions SELECT ?,username,revision,? FROM staff_accounts
              WHERE username=? AND changes()=1`,hash(token),at+hour,username),
            stmt('DELETE FROM staff_sessions WHERE username=? AND revision<=? AND changes()=1',username,account.revision)
          ]);
          if (!result[0].meta.changes || !result.at(-2).meta.changes) fail(409,'The account changed. Sign in again with the latest password.');
          return output({ok:true},200,setCookie(staffCookie,token,3600,true));
        }
        const challenge=await mfa.begin(username,account.revision);
        if(challenge)return challenge;
        expires=Date.now()+hour;
      } else {
        if (!account || account.disabled) fail(401,'Sign-in failed.');
        const response=await firebaseRequest(env.FIREBASE_AUTH_API_KEY,'signInWithPassword',{
          email:account.email,password:input.password,returnSecureToken:true
        });
        if (response.status===429) fail(429,'Too many attempts. Try again later.');
        if (response.status>=500) fail(503,'Staff sign-in is temporarily unavailable.');
        if (!response.ok) fail(401,'Sign-in failed.');
        const {idToken}=await response.json();
        const claims=await verifyFirebaseToken(idToken,env.FIREBASE_PROJECT_ID,Date.now());
        if (claims?.sub!==account.firebase_uid) fail(401,'Sign-in failed.');
        expires=claims.exp*1000;
      }
      const token=secret();
      const result=await db.batch([
        stmt(`DELETE FROM ${staffSessionTable} WHERE expires<=? OR token=?`,now,staffTokenHash),
        stmt(`INSERT INTO ${staffSessionTable} SELECT ?,username,revision,? FROM ${staffAccountTable}
          WHERE username=? AND disabled=0 AND revision=?`,hash(token),expires,username,account.revision)
      ]);
      if (!result[1].meta.changes) fail(401,'Sign-in failed.');
      return output({ok:true},200,setCookie(staffCookie,token,Math.floor((expires-Date.now())/1000),passwordAccounts || url.protocol==='https:'));
    }
    await throttle('staff');
    if (!keyPattern.test(env.STAFF_RANDOM_HASH ?? '')) fail(503,'Staff sign-in has not been configured.');
    const {passphrase}=await json(request);
    if (!validPass(passphrase,16)) fail(401,'Sign-in failed.');
    if (!timingSafeEqual(Buffer.from(hash(passphrase),'hex'),Buffer.from(env.STAFF_RANDOM_HASH,'hex'))) fail(401,'Sign-in failed.');
    return session('kv_staff',null,null,now+8*hour);
  }
  if (method==='POST' && path==='/api/guest/unlock') {
    await throttle('guest');
    const {token,code}=await json(request);
    const wrong=()=>fail(401,'That phrase or code did not match. Check your invitation and try again.');
    if (typeof token!=='string' || !tokenPattern.test(token) || typeof code!=='string') wrong();
    const share=await one('SELECT * FROM shares WHERE token=? AND revoked IS NULL AND expires>?',hash(token),now);
    if (!share) wrong();
    if(diag){diag.share=share.id;diag.mark('authorization');}
    await throttle('share',share.id);
    let candidate;
    if (/^hmac-v1:[a-f0-9]{64}$/.test(share.verifier) && codePattern.test(code)) {
      candidate=guestCodeVerifier(env.GUEST_CODE_KEY,share.id,share.salt,code);
    } else if (/^phrase-v1:[a-f0-9]{64}$/.test(share.verifier)) {
      const normalized=normalizePhrase(code);
      if (!/^[a-z]{3,8}(?:-[a-z]{3,8}){2}(?:(?:-[a-z]{3,8}){2}){0,2}$/.test(normalized)) wrong();
      candidate=phraseVerifier(env.GUEST_CODE_KEY,share.id,share.salt,normalized);
    }
    if (!candidate || !timingSafeEqual(Buffer.from(candidate),Buffer.from(share.verifier))) wrong();
    return session('kv_guest',share.id,share.revision,Math.min(share.expires,now+8*hour));
  }
  if (path.startsWith('/api/staff/')) {
    const account=await requireStaff();
    let requestPrincipal=null;
    if(env.TOUR_UAC==='1'){
      if(!passwordAccounts)fail(503,'UAC requires independent staff accounts.');
      requestPrincipal=await createPolicyStore(db).principal(account);
      let input=['POST','PATCH','PUT'].includes(method)&&!['/api/staff/photos','/api/staff/sign-out','/api/staff/cleanup'].includes(path)?await json(request.clone()):{};
      if(path==='/api/staff/photos')input={purpose:url.searchParams.get('purpose'),apartment:url.searchParams.get('apartment')};
      const rule=await enforceStaffRequest(requestPrincipal,method,path,input,async share=>(await all('SELECT apartment FROM permissions WHERE share=?',share)).map(r=>r.apartment));
      if(method==='GET'&&!effectivePermission(requestPrincipal,'apartment.private.view').allowed)for(const apartment of rule.apartments??[]){if(await one('SELECT 1 FROM versions WHERE apartment=? AND available<? AND NOT EXISTS(SELECT 1 FROM apartment_visibility WHERE apartment=?) LIMIT 1',apartment,draftOnly,apartment))fail(403,'Private published viewing is not permitted.');}

    }
    async function sitePolicy(key,defaults) {
      const row=requestPrincipal && await one('SELECT value,revision FROM uac_policy WHERE key=?',key);
      return row ? {...validatePolicy(key,JSON.parse(row.value)),revision:row.revision} : {...defaults,revision:0};
    }
    const operation=request.headers.get('Idempotency-Key');
    if(operation!==null && !idPattern.test(operation)) fail(400,'Invalid operation ID.');
    const actor=account.username ?? ('session:'+hash(account.token));
    async function requireUploadQueue(apartment){if(!requestPrincipal||!idPattern.test(apartment??''))fail(403,'Authorized queued apartment required.');if(!await one("SELECT 1 FROM uploads_gallery,json_each(apartments) WHERE value=?",apartment))fail(403,'This apartment is no longer accepting uploads.');if(await one("SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3)",apartment))fail(403,'Apartment is unavailable.');}
    if(path==='/api/staff/uploads'){if(!requestPrincipal)fail(404,'Not found.');const input=method==='PATCH'?await json(request):{};return output(await uploadsApi({db,principal:requestPrincipal,username:account.username,sessionHash:staffTokenHash,method,input,list:async()=>visibleApartments(requestPrincipal,await uploadInventory()),fail}));}
    if(['POST','PATCH','PUT','DELETE'].includes(method))await requireCurrentSchema();
    if(path==='/api/staff/mfa' && mfa){
      if(method==='GET')return mfa.info(account);
      if(method!=='POST')fail(405,'Use your account settings.');
      const input=await json(request,2048);
      return mfa.settings(account,input,async a=>{
        await throttle('factor-password',account.username);
        await reserveHash();
        if(!validPass(input.password,1)||!(await derivePassword(env,url,'verify',{password:input.password,verifier:a.password_verifier},diag)).valid)
          fail(400,'Check your current password.');
      });
    }
    if(path==='/api/staff/version'&&method==='GET')return output({...release,build:env.APP_BUILD??release.version,deployment:env.CF_VERSION_METADATA?.id??'unavailable',installedSchema:env.SCHEMA_REQUIRED?Number((await one('SELECT MAX(version) n FROM app_migrations'))?.n??0):null});
    if(path==='/api/staff/events'&&method==='POST'){if(env.DIAGNOSTICS_ENABLED!=='1')return output({accepted:false});await throttle('diagnostic-events',account.username);const b=await json(request,8192);let events;try{events=validateClientEvents(b);}catch{fail(400,'Invalid diagnostic milestones.');}if(b.apartment&&!authorize(requestPrincipal,'apartment.view',{id:b.apartment}).allowed)fail(403,'Apartment not authorized.');if(b.apartment&&!idPattern.test(b.apartment))fail(400,'Invalid apartment identifier.');const d=createDiagnostic(request,env);d.actor=account.username;d.apartment=idPattern.test(b.apartment??'')?b.apartment:null;d.category=b.category;d.events=events;d.stage=events.at(-1).stage;const status=events.some(e=>(e.status??200)>=400)?400:200;const result=d.finish(status);result.operation=b.operation;result.span=b.operation;result.code=status===400?'CLIENT_REPORTED_FAILURE':'CLIENT_MILESTONE';result.saved='unknown';result.cause='unknown';result.message='Browser-reported milestone; server outcome is not inferred.';result.suggestion='Review server spans with the same operation ID before retrying.';await storeDiagnostic(db,result,{source:'browser-reported'});return output({accepted:true});}
    if(path==='/api/staff/diagnostics'){if(account.role!=='administrator')fail(403,'Administrator required.');if(env.DIAGNOSTICS_ENABLED!=='1')fail(503,'Diagnostics are not enabled.');if(method==='GET'){try{return output({...await diagnosticQuery(db,url),configuration:{...release,build:env.APP_BUILD??release.version,deployment:env.CF_VERSION_METADATA?.id??'unavailable',passwordMode:passwordAccounts,privateImages:true,logDailyCap:2000}});}catch{fail(400,'Invalid diagnostic filter or unavailable schema.');}}if(method==='PUT'){const b=await json(request,1024);if(!['off','error','normal','detail'].includes(b.level)||!Number.isInteger(b.days)||b.days<1||b.days>30||!Number.isInteger(b.max_rows)||b.max_rows<100||b.max_rows>10000)fail(400,'Invalid diagnostic settings.');await run('UPDATE diagnostic_settings SET level=?,days=?,max_rows=? WHERE id=1',b.level,b.days,b.max_rows);return output({ok:true});}}
    if(path==='/api/staff/me'&&method==='GET'){
      if(!requestPrincipal)return output({role:account.role,passwordAccounts,permissions:null});
      return output({username:account.username,passwordAccounts,role:requestPrincipal.role,permissions:Object.fromEntries(Object.keys(PERMISSIONS).map(a=>[a,effectivePermission(requestPrincipal,a).allowed]))});
    }
    if(path==='/api/staff/uac'){
      if(!requestPrincipal||requestPrincipal.role!=='administrator')fail(403,'Administrator UAC required.');
      const policies=createPolicyStore(db);
      if(method==='GET'){
        const policyRows=await all('SELECT key,value,revision FROM uac_policy ORDER BY key');
        const accounts=await all('SELECT a.username,a.role,a.disabled,a.revision,h.last_login FROM staff_accounts a LEFT JOIN staff_login_history h USING(username) WHERE length(a.password_verifier)>0 ORDER BY a.username');
        return output({roles:ROLES,defaults:Object.fromEntries(ROLES.map(r=>[r,defaultPermissions(r)])),permissions:PERMISSIONS,accounts:await Promise.all(accounts.map(a=>policies.inspect(a,policyRows))),policies:policyRows,apartments:await all('SELECT apartment AS id,title FROM versions WHERE NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=versions.apartment AND h.state=2) AND seq=(SELECT MAX(v.seq) FROM versions v WHERE v.apartment=versions.apartment) ORDER BY title'),history:await all('SELECT * FROM access_history ORDER BY id DESC LIMIT 200'),activity:await all('SELECT * FROM activity_history ORDER BY id DESC LIMIT 200')});
      }
      if(method==='PATCH'){
        const input=await json(request,2048),role=input.role==='staff'?'editor':input.role;
        if(!['administrator','editor'].includes(role)||!usernamePattern.test(input.username)||!Number.isSafeInteger(input.expectedRevision))fail(400,'Choose an existing user, role and revision.');
        const target=await one('SELECT role,revision FROM staff_accounts WHERE username=?',input.username);if(!target)fail(404,'User not found.');
        try{const result=await db.batch([
          stmt(`UPDATE staff_accounts SET role=?,revision=revision+1 WHERE username=? AND password_verifier<>'' AND revision=?
            AND (?<>'editor' OR role<>'administrator' OR disabled=1 OR EXISTS(
              SELECT 1 FROM staff_accounts JOIN staff_factors USING(username) WHERE username<>? AND role='administrator' AND disabled=0 AND password_verifier GLOB 'scrypt-v1$*'))
            AND EXISTS(SELECT 1 FROM staff_accounts a JOIN staff_sessions s USING(username) WHERE a.username=? AND a.role='administrator' AND a.disabled=0 AND s.revision=a.revision AND s.token=? AND s.expires>?)`,role,input.username,input.expectedRevision,role,input.username,account.username,staffTokenHash,Date.now()),
          stmt('INSERT INTO access_history(actor,target,previous,new_value,created) SELECT ?,?,?,?,? WHERE changes()=1',account.username,'role:'+input.username,JSON.stringify({role:target.role}),JSON.stringify({role}),Date.now())
        ]);if(!result[0].meta.changes)fail(409,'Reload and check that another Administrator has set a private password.');}catch(error){fail(409,error.message.includes('Last active')?'The last active Administrator must be preserved.':'Role change could not be saved. Reload.');}return output({ok:true});
      }
      if(method==='PUT'){
        const input=await json(request);try{return output(await policies.save({username:account.username,sessionHash:staffTokenHash},input.key,input.value,input.expectedRevision));}catch(error){fail(error.message.includes('changed')?409:400,error.message);}
      }
      fail(405,'Unsupported UAC operation.');
    }
    if (path==='/api/staff/accounts') {
      if (account.role!=='administrator') fail(403,'Administrator access required.');
      const administratorGuard=`EXISTS(SELECT 1 FROM ${staffAccountTable} a JOIN ${staffSessionTable} s USING(username)
        WHERE a.username=? AND a.revision=? AND a.role='administrator' AND a.disabled=0
        AND s.token=? AND s.revision=a.revision AND s.expires>?)`;
      const administratorSession=()=>[account.username,account.revision,staffTokenHash,Date.now()];
      if (method==='GET') return output({passwordAccounts,canRetire:!!requestPrincipal,currentUsername:account.username,
        requireStaffMfa:passwordAccounts && !!await one("SELECT 1 FROM factor_rules WHERE name='*'"),
        accounts:await all(`SELECT username,role,disabled ${passwordAccounts?", EXISTS(SELECT 1 FROM staff_factors WHERE username=staff_accounts.username) AS enrolled, password_verifier NOT GLOB 'scrypt-v1$*' AS pending, password_verifier='reset-required' AS needsReset":''} FROM ${staffAccountTable} ${passwordAccounts?"WHERE password_verifier<>''":''} ORDER BY username`)});
      if (method==='POST') {
        const input=await json(request,2048);
        const username=normalizeUsername(input.username);
        const {firebaseUid,email,role}=input;
        if (!usernamePattern.test(username) || !['editor','administrator'].includes(role)) fail(400,'Enter a valid username and role.');
        let result,issued;
        if (passwordAccounts) {
          if ('password' in input) fail(400,'Reload this page to get a temporary password.');
          issued=await issueTemporary(env,url,diag,reserveHash);
          result=await run(`INSERT INTO staff_accounts(username,password_verifier,role)
            SELECT ?,?,? WHERE ${administratorGuard} ON CONFLICT DO NOTHING`,
            username,issued.record,role,...administratorSession());
        } else {
          if (typeof firebaseUid!=='string' || !firebaseUidPattern.test(firebaseUid) ||
            typeof email!=='string' || !emailPattern.test(email)) fail(400,'Enter a Firebase user UID and email.');
          result=await run(`INSERT INTO firebase_staff_accounts(username,firebase_uid,email,role)
            SELECT ?,?,?,? WHERE ${administratorGuard} ON CONFLICT DO NOTHING`,username,firebaseUid,email,role,...administratorSession());
        }
        if (!result.meta.changes) fail(409,'Username or administrator session changed.');
        return output({ok:true,...issued?.receipt},201);
      }
      if (method==='PATCH') {
        const input=await json(request,2048);
        const username=normalizeUsername(input.username);
        if(passwordAccounts && input.action==='policy'){
          if(typeof input.required!=='boolean')fail(400,'Choose the Staff rule.');
          await mfa.administer(account,input,stmt(input.required?
            "INSERT OR IGNORE INTO factor_rules SELECT '*' WHERE changes()=1":
            "DELETE FROM factor_rules WHERE name='*' AND changes()=1"));
          return output({ok:true});
        }
        if (!usernamePattern.test(username) || username===account.username) fail(400,'Choose another staff account.');
        const reset=input.action==='reset';
        if (passwordAccounts && requestPrincipal && input.action==='retire') {
          // Reserve the name for audit history. A new person must never inherit this identity.
          const result=await db.batch([
            stmt(`UPDATE staff_accounts SET password_verifier='',revision=revision+1
              WHERE username=? AND disabled=1 AND password_verifier<>'' AND ${administratorGuard}`,username,...administratorSession()),
            stmt('DELETE FROM staff_sessions WHERE username=? AND changes()=1',username)
          ]);
          if(!result[0].meta.changes)fail(409,'Disable this account first. Check your session and try again.');
          return output({ok:true});
        }
        if(passwordAccounts && input.action==='reset-device'){
          if(input.verified!==true)fail(400,'Check identity outside this site first.');
          const target=await one("SELECT revision FROM staff_accounts WHERE username=? AND password_verifier<>''",username);
          if(!target)fail(409,'Choose an existing account.');
          const issued=await issueTemporary(env,url,diag,reserveHash);
          const result=await mfa.administer(account,input,stmt(`UPDATE staff_accounts SET password_verifier=?,revision=revision+1
            WHERE username=? AND revision=? AND changes()=1 AND ${administratorGuard}`,
            issued.record.replace('temp-v1','recover-v1'),username,target.revision,...administratorSession()));
          if(!result.meta.changes)fail(409,'Reload and check the account.');
          return output({ok:true,...issued.receipt});
        }
        if (!['reset','disable','enable'].includes(input.action)) fail(400,'Choose a valid account action.');
        const target=await one(`SELECT ${passwordAccounts?'username,revision':'email'} FROM ${staffAccountTable} WHERE username=?`,username);
        if (!target) fail(404,'Staff account not found.');
        if (reset && passwordAccounts) {
          if ('password' in input) fail(400,'Reload this page to get a temporary password.');
          const issued=await issueTemporary(env,url,diag,reserveHash);
          const result=await run(`UPDATE staff_accounts SET password_verifier=?,revision=revision+1
            WHERE username=? AND revision=? AND password_verifier<>'' AND ${administratorGuard}`,
            issued.record,username,target.revision,...administratorSession());
          if (!result.meta.changes) fail(409,'Account or administrator session changed.');
          return output({ok:true,...issued.receipt});
        }
        const result=await run(`UPDATE ${staffAccountTable} SET
          ${passwordAccounts && input.action==='disable' ?
            "password_verifier=CASE WHEN password_verifier GLOB 'temp-v1$*' OR password_verifier GLOB 'recover-v1$*' THEN 'reset-required' ELSE password_verifier END," : ''}
          disabled=CASE WHEN ? THEN disabled ELSE ? END,
          revision=revision+1 WHERE username=? ${passwordAccounts?"AND password_verifier<>''":''} AND ${administratorGuard}`,Number(reset),Number(input.action==='disable'),username,...administratorSession());
        if (!result.meta.changes) fail(409,'Account or administrator session changed.');
        if (reset) {
          await throttle('staff-reset',username);
          const response=await firebaseRequest(env.FIREBASE_AUTH_API_KEY,'sendOobCode',{
            requestType:'PASSWORD_RESET',email:target.email
          });
          if (!response.ok) fail(503,'Firebase could not send the reset email.');
        }
        return output({ok:true});
      }
    }
    if (method==='POST' && path==='/api/staff/sign-out') {
      await run(individualAccounts?`DELETE FROM ${staffSessionTable} WHERE token=?`:'DELETE FROM sessions WHERE token=?',
        individualAccounts?staffTokenHash:cookie(request,'kv_staff'));
      return output({ok:true},200,setCookie(staffCookie,'',0,passwordAccounts || url.protocol==='https:'));
    }
    let offlineHours,policyStamp;
    if (path==='/api/staff/offline' || path.startsWith('/api/staff/offline/')) {
      const limit=env.TOUR_OFFLINE_HOURS===undefined ? 24 : Number(env.TOUR_OFFLINE_HOURS);
      const policy=await sitePolicy('site:offline',{hours:limit});
      if (policy.revision && policy.hours===0) fail(403,'Offline downloads are turned off by your agency.');
      if (!Number.isInteger(limit) || limit<1 || limit>168) fail(503,'Offline access duration is not configured correctly.');
      offlineHours=Math.min(limit,policy.hours);
      // Do not persist usernames in the device vault. Invalidate older grants on policy or account changes.
      policyStamp=hash(JSON.stringify([actor,account.revision,policy.revision,offlineHours]));
    }
    if (method==='GET' && path==='/api/staff/offline') {
      const apartments=await all(`SELECT v.apartment AS id,v.title,CAST(v.seq AS TEXT) AS revision,v.manifest,EXISTS(SELECT 1 FROM versions p WHERE p.apartment=v.apartment AND p.available<? AND NOT EXISTS(SELECT 1 FROM apartment_visibility WHERE apartment=v.apartment)) AS published,
        (SELECT SUM(p.bytes) FROM json_each(v.photos) j JOIN photos p ON p.id=j.value WHERE NOT EXISTS(SELECT 1 FROM json_each(v.manifest,'$.builder.excluded') e WHERE e.value=j.key)) AS bytes
        FROM versions v WHERE v.seq=(SELECT MAX(seq) FROM versions WHERE apartment=v.apartment)
        AND json_array_length(v.manifest,'$.rooms')>0
        AND (json_extract(v.manifest,'$.grid.mode')='graph' OR (COALESCE(json_array_length(v.manifest,'$.builder.unplaced'),0)=0 AND COALESCE(json_array_length(v.manifest,'$.builder.missing'),0)=0
        AND NOT EXISTS(SELECT 1 FROM json_each(v.manifest,'$.rooms') r,json_each(r.value,'$.links') l WHERE json_extract(l.value,'$.pending')=1)))
        AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment AND h.state IN (2,3))
        ORDER BY v.title`,draftOnly);
      return output({apartments:(requestPrincipal?visibleApartments(requestPrincipal,apartments):apartments).flatMap(({manifest,...a})=>{try{validateApartment(JSON.parse(manifest));return [a];}catch{return [];}}),now,policyStamp});
    }
    const offline=/^\/api\/staff\/offline\/([a-f0-9]{32})\/(manifest|images\/([a-z0-9-]+))$/.exec(path);
    if (method==='GET' && offline) {
      const [,apartment,,room]=offline;
      const version=await one(`SELECT v.*${room?'':`,(SELECT json_group_array(json_object('room',j.key,'bytes',p.bytes))
        FROM json_each(v.photos) j JOIN photos p ON p.id=j.value) AS offline_images`} FROM versions v WHERE v.apartment=?
        AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment AND h.state IN (2,3))
        ORDER BY v.seq DESC LIMIT 1`,apartment);
      if (!version) fail(404,'Offline tour not found.');
      let offlineTour;try { const tour=validateApartment(JSON.parse(version.manifest));offlineTour=cleanTour(tour); if(tour.rooms.some(r=>r.links.some(l=>l.pending)))throw Error('Unpositioned doorway.'); } catch(error) { fail(409,'Finish this apartment before downloading it offline.'); }
      const revision=String(version.seq);
      if (room) {
        if (url.searchParams.get('revision')!==revision) fail(409,'The apartment changed. Download the new version.');
        if(!offlineTour.rooms.some(r=>r.id===room))fail(404,'Viewpoint is excluded.');return tourAsset(version,room,env,false,diag);
      }
      const images=JSON.parse(version.offline_images).filter(i=>offlineTour.rooms.some(r=>r.id===i.room));
      return output({tour:offlineTour,revision,expires:now+offlineHours*hour,images,policyStamp});
    }
    if (method==='POST' && path==='/api/staff/photos') {
      if(url.searchParams.get('purpose')==='uploads')await requireUploadQueue(url.searchParams.get('apartment'));
      if (request.headers.get('Content-Type')!=='image/jpeg') fail(415,'Send one stitched JPEG.');
      const blob=await limitedBody(request,MAX_JPEG);
      const view=new Uint8Array(await blob.arrayBuffer());
      let bytes;
      try {
        diag?.mark('validation',{bytes:blob.size});
        const {width,height}=inspectJpegBytes(view);diag?.mark('validation',{bytes:blob.size,width,height});
        if (width>8192 || height>4096) fail(400,'JPEG dimensions exceed 8192 × 4096.');
        const end=view.subarray(-2);
        if (end[0]!==255 || end[1]!==217) fail(400,'JPEG is truncated.');
        bytes=cleanJpeg(view);
      } catch (error) { fail(400,error.message); }
      const photo=operation ? createHmac('sha256',env.GUEST_CODE_KEY).update(JSON.stringify([actor,operation])).update(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).digest('hex').slice(0,32) : id();
      const priorPhoto=operation && await one('SELECT ready FROM photos WHERE id=?',photo);
      if(priorPhoto?.ready===-1)fail(409,'Photo cleanup is in progress. Choose the photo again.');
      if(priorPhoto?.ready===1)return output({id:photo,bytes:bytes.byteLength},201);
      if(!priorPhoto){
      try { await db.batch([
        stmt(`INSERT INTO photos(id,bytes) SELECT ?,? WHERE
          (SELECT COUNT(*) FROM photo_age WHERE created>=?)<800`,photo,bytes.byteLength,now-now%86400000),
        stmt('INSERT INTO photo_age SELECT ?,? WHERE EXISTS(SELECT 1 FROM photos WHERE id=?)',photo,now,photo)
      ]).then(([reservation])=>{ if (!reservation.meta.changes) fail(429,'Daily pilot upload limit reached. Retry after midnight UTC.'); }); }
      catch(error) { if(operation && error.message.includes('UNIQUE'))fail(503,'Upload in progress. Retry shortly.'); if (error.message.includes('photo budget exceeded')) fail(507,'Private photo storage limit reached.'); throw error; }
      }
      // Reservations count even if a write fails ambiguously, so parallel uploads cannot exceed the budget.
      if(diag)await diag.time('storage',async()=>env.PHOTOS.put(photo,bytes));else await env.PHOTOS.put(photo,bytes);
      await db.batch([stmt('UPDATE photos SET ready=1 WHERE id=? AND ready=0',photo),
        ...(requestPrincipal?[stmt('INSERT OR IGNORE INTO photo_ownership(photo,username) VALUES(?,?)',photo,account.username)]:[])]);
      return output({id:photo,bytes:bytes.byteLength},201);
    }
    if (method==='POST' && path==='/api/staff/apartments') {
      const {tour:inputTour,photos,replacement,expectedVersion,purpose,importKey}=await json(request);
      let tour;try{validateApartment(inputTour,{draft:true});tour=cleanTour(inputTour);}catch{fail(400,"Invalid apartment data.");}
      if(operation && importKey!==undefined)fail(400,'Use one retry identifier per operation.');
      if(importKey!==undefined){if(purpose!=='import'||replacement||!idPattern.test(importKey))fail(400,'Invalid migration retry key.');const receipt=await one('SELECT apartment FROM migration_receipts WHERE username=? AND request_key=?',account.username,importKey);if(receipt){if(!authorize(requestPrincipal,'apartment.view',{id:receipt.apartment}).allowed)fail(403,'Previous import is outside current scope.');if(await one('SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3)',receipt.apartment))fail(409,'Previous import is archived or removed. Review the catalog before importing again.');const previous=await current(receipt.apartment);if(!previous)fail(409,'Previous import no longer exists.');return output({id:receipt.apartment,version:previous.seq,replayed:true},201);}}
      if(diag&&purpose==='import')diag.category='migration';
      async function replayDraft(){
        if(!operation)return null;
        const receipt=await one('SELECT r.apartment,r.revision,v.manifest,v.photos FROM draft_receipts r JOIN versions v ON v.apartment=r.apartment AND v.seq=r.revision WHERE actor=? AND operation=?',actor,operation);
        if(!receipt)return null;
        if((replacement && replacement!==receipt.apartment)||receipt.revision!==(replacement?expectedVersion+1:1)||receipt.manifest!==JSON.stringify(tour)||receipt.photos!==JSON.stringify(photos))fail(409,'This save identifier belongs to another edit.');
        if(requestPrincipal && !authorize(requestPrincipal,'apartment.view',{id:receipt.apartment}).allowed)fail(403,'Apartment access changed.');
        if(purpose==='uploads')await requireUploadQueue(receipt.apartment);
        if(await one('SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3)',receipt.apartment))fail(409,'Apartment is unavailable.');
        return output({id:receipt.apartment,version:receipt.revision,available:draftOnly,replayed:true},201);
      }
      const replay=await replayDraft();if(replay)return replay;
      let uploadedCount;
      if(purpose==='uploads'){await requireUploadQueue(replacement);const previous=await current(replacement);if(!previous||previous.seq!==expectedVersion)fail(409,'Apartment changed. Reload before uploading again.');try{uploadedCount=assertAdditiveUpload(cleanTour(JSON.parse(previous.manifest)),JSON.parse(previous.photos),tour,photos);}catch(error){fail(400,error.message);}}
      try { validateApartment(tour,{draft:true}); } catch (error) { fail(400,error.message); }
      if (tour.rooms.length>MAX_ROOMS) fail(400,'Tour is too large.');
      const complete= tour.rooms.filter(room=>!tour.builder?.missing.includes(room.id));
      if (!photos || Object.keys(photos).length!==complete.length ||
          complete.some(room=>typeof photos[room.id]!=='string' || !idPattern.test(photos[room.id]))) fail(400,'One uploaded JPEG is required per complete viewpoint.');
      const ids=[...new Set(Object.values(photos))];
      if(requestPrincipal&&replacement){const old=await current(replacement);if(old&&(Object.keys(JSON.parse(old.photos)).length!==Object.keys(photos).length||Object.entries(JSON.parse(old.photos)).some(([key,value])=>photos[key]!==value))&&!effectivePermission(requestPrincipal,'image.upload').allowed)fail(403,'Replacing images is not permitted.');}

      if(requestPrincipal&&requestPrincipal.role!=='administrator'){
        for(const photo of ids){
          // An upload receipt cannot grant continuing access after a tour is withdrawn or reassigned.
          const references=await all(`SELECT DISTINCT v.apartment AS id,h.state,
            EXISTS(SELECT 1 FROM versions p WHERE p.apartment=v.apartment AND p.available<? AND h.state IS NULL) AS published
            FROM versions v JOIN json_each(v.photos) j LEFT JOIN apartment_visibility h ON h.apartment=v.apartment
            WHERE j.value=? AND v.seq=(SELECT MAX(seq) FROM versions WHERE apartment=v.apartment)`,draftOnly,photo);
          if(!references.length && await one('SELECT 1 FROM photo_ownership WHERE photo=? AND username=? AND NOT EXISTS(SELECT 1 FROM versions v,json_each(v.photos) j WHERE j.value=?)',photo,account.username,photo))continue;
          if(!visibleApartments(requestPrincipal,references.filter(r=>![2,3].includes(r.state))).length)fail(403,'Photo is outside your apartment access.');
        }
      }
      if (replacement && !idPattern.test(replacement)) fail(400,'Invalid apartment.');
      const apartment=replacement || id();
      if (replacement && (!Number.isSafeInteger(expectedVersion) || expectedVersion<1)) fail(409,'Reopen the latest apartment draft before saving.');
      const prior=replacement ? expectedVersion : 0;
      const seq=prior+1;
      const available=draftOnly;
      try {
        const statement=stmt(`INSERT INTO versions SELECT ?,?,?,?,?,?
          WHERE NOT EXISTS(SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3))
          ${purpose==='uploads'?'AND EXISTS(SELECT 1 FROM uploads_gallery,json_each(apartments) WHERE value=?)':''}
          AND COALESCE((SELECT MAX(seq) FROM versions WHERE apartment=?),0)=?
          AND (SELECT COUNT(*) FROM photos WHERE ready=1 AND id IN (${ids.map(()=>'?').join(',')||'NULL'}))=?`,
          apartment,seq,tour.title,JSON.stringify(tour),JSON.stringify(photos),available,apartment,...(purpose==='uploads'?[apartment]:[]),apartment,prior,...ids,ids.length);
        const writes=[statement];
        if(operation)writes.push(stmt('INSERT INTO draft_receipts SELECT ?,?,?,? WHERE changes()=1',actor,operation,apartment,seq));
        else if(importKey)writes.push(stmt('INSERT INTO migration_receipts SELECT ?,?,?,? WHERE changes()=1',account.username,importKey,apartment,now));
        if(requestPrincipal?.role==='staff'&&!replacement&&requestPrincipal.scope.mode==='selected')writes.push(stmt(`INSERT INTO uac_policy(key,value,revision,changed_by,changed_at)
          SELECT ?,json_object('scope',json_object('mode','selected','apartments',json_array(?))),1,?,? WHERE changes()=1
          ON CONFLICT(key) DO UPDATE SET value=json_set(uac_policy.value,'$.scope',json_insert(COALESCE(json_extract(uac_policy.value,'$.scope'),json('{"mode":"selected","apartments":[]}')),'$.apartments[#]',?)),revision=revision+1,changed_by=excluded.changed_by,changed_at=excluded.changed_at
          WHERE COALESCE(json_extract(uac_policy.value,'$.scope.mode'),'selected')='selected'`, 'user:'+account.username,apartment,account.username,now,apartment));
        // Keep the changes() chain for idempotency and automatic scope assignment intact.
        if(requestPrincipal && ids.length)writes.push(stmt('DELETE FROM photo_ownership WHERE photo IN ('+ids.map(()=>'?').join(',')+') AND EXISTS(SELECT 1 FROM versions v,json_each(v.photos) j WHERE j.value=photo_ownership.photo)',...ids));
        const saved=writes.length===1?await statement.run():(await db.batch(writes))[0];
        if (!saved.meta.changes) {const previous=await replayDraft();if(previous)return previous;fail(409,'Apartment or uploads changed. Review your edits before reloading.');}
      } catch(error) { if (error.message.includes('UNIQUE')) {const previous=await replayDraft();if(previous)return previous;fail(409,'This apartment changed. Review your edits before reloading.');} throw error; }

      return output({id:apartment,version:seq,available,...(uploadedCount?{uploadedCount}: {})},201);
    }
    const staffTour=/^\/api\/staff\/tours\/([a-f0-9]{32})\/(manifest|thumbnail|images\/([a-z0-9-]+))$/.exec(path);
    const lifecycle=/^\/api\/staff\/apartments\/([a-f0-9]{32})$/.exec(path);
    if (method==='PATCH' && lifecycle) {
      const apartment=lifecycle[1];
      const {action,expectedVersion,privacyReviewed}=await json(request);
      if(action==='remove' && (await sitePolicy('site:retention',{hold:false})).hold) fail(409,'A records hold blocks removal.');
      const latest=await current(apartment);
      const state=await one('SELECT state FROM apartment_visibility WHERE apartment=?',apartment);
      if (!latest || state?.state===2) fail(404,'Apartment not found.');
      if (latest.seq!==expectedVersion) fail(409,'This apartment changed. Reopen it before continuing.');
      if (state?.state===3 && action!=='restore') fail(409,'Restore the archived apartment before editing or publishing.');
      const guard='?=(SELECT MAX(seq) FROM versions WHERE apartment=?) AND NOT EXISTS(SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3))';
      const args=[latest.seq,apartment,apartment];
      if (action==='publish') {
        if(privacyReviewed!==true)fail(400,'Check every room and label before publishing.');
        try { validateApartment(JSON.parse(latest.manifest)); } catch(error) { fail(400,error.message); }
        if (validateApartment(JSON.parse(latest.manifest)).rooms.some(room=>room.links.some(link=>link.pending))) fail(400,'Position every return arrow before publishing.');
        const result=await db.batch([
          stmt(`UPDATE versions SET available=? WHERE apartment=? AND seq<>? AND ${guard}
            AND EXISTS(SELECT 1 FROM apartment_visibility WHERE apartment=? AND state=1)`,draftOnly,apartment,latest.seq,...args,apartment),
          stmt(`UPDATE versions SET available=MIN(available,?) WHERE apartment=? AND seq=? AND ${guard}`,now+60000,apartment,latest.seq,...args),
          stmt(`DELETE FROM apartment_visibility WHERE apartment=? AND ${guard}`,apartment,...args)
        ]);
        if (!result[1].meta.changes) fail(409,'This apartment changed. Reopen it.');
      } else if (action==='restore') {
        const result=await run(`UPDATE apartment_visibility SET state=1 WHERE apartment=? AND state=3
          AND ?=(SELECT MAX(seq) FROM versions WHERE apartment=?)`,apartment,latest.seq,apartment);
        if (!result.meta.changes) fail(409,'Only an archived apartment can be restored.');
      } else if (['unpublish','remove','archive'].includes(action)) {
        const result=await run(`INSERT INTO apartment_visibility SELECT ?,? WHERE ${guard}
          ON CONFLICT(apartment) DO UPDATE SET state=excluded.state`,apartment,{unpublish:1,remove:2,archive:3}[action],...args);
        if (!result.meta.changes) fail(409,'This apartment changed. Reopen it.');
      } else fail(400,'Unknown apartment action.');
      return output({ok:true});
    }
    if (method==='GET' && staffTour) {
      if (await one('SELECT 1 FROM apartment_visibility WHERE apartment=? AND state=2',staffTour[1])) fail(404,'Tour not found.');
      const version=await current(staffTour[1]);
      if(staffTour[2]==='thumbnail'&&(!version||!JSON.parse(version.photos)[JSON.parse(version.manifest).startRoom]))fail(404,'No starting-room image yet.');
      if (url.searchParams.has('version') && String(version?.seq)!==url.searchParams.get('version')) fail(409,'Tour changed. Export again.');
      return tourAsset(version,staffTour[2]==='thumbnail'?JSON.parse(version.manifest).startRoom:staffTour[3],env,false,diag);
    }
    const draftRoute=/^\/api\/staff\/drafts\/([a-f0-9]{32})$/.exec(path);
    if (method==='GET' && draftRoute) {
      const apartment=draftRoute[1];
      if (await one('SELECT 1 FROM apartment_visibility WHERE apartment=? AND state IN (2,3)',apartment)) fail(404,'Draft not found.');
      const version=await current(apartment);
      if (!version) fail(404,'Tour not found.');
      return output({tour:cleanTour(JSON.parse(version.manifest)),photos:JSON.parse(version.photos),revision:version.seq});
    }
    if (path==='/api/staff/cleanup' && ['GET','POST'].includes(method)) {
      const {days,hold}=await sitePolicy('site:retention',{days:1,hold:false});
      const cutoff=now-days*24*hour;
      // Count the same candidates that a bounded cleanup will prune. No titles or photo IDs.
      const eligible=`EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment AND h.state=2)
        OR (v.seq<(SELECT MAX(d.seq) FROM versions d WHERE d.apartment=v.apartment)
          AND (v.available=? OR (v.available<=? AND v.seq<
            (SELECT MAX(p.seq) FROM versions p WHERE p.apartment=v.apartment AND p.available<=?))))`;
      if (method==='GET') {
        const revisions=await one(`SELECT COUNT(*) AS pending FROM versions v WHERE ${eligible}`,draftOnly,now,now);
        const media=await one(`SELECT COUNT(*) AS unused, COUNT(CASE WHEN p.ready=-1 OR a.created<? THEN 1 END) AS eligible
          FROM photos p LEFT JOIN photo_age a ON p.id=a.id WHERE NOT EXISTS
          (SELECT 1 FROM versions v,json_each(v.photos) j WHERE j.value=p.id)`,cutoff);
        const removed=await all(`SELECT h.apartment AS id, EXISTS(SELECT 1 FROM versions WHERE apartment=h.apartment) AS pending
          FROM apartment_visibility h WHERE h.state=2 ORDER BY h.apartment`);
        return output({days,hold,removed,...revisions,...media});
      }
      if (hold) fail(409,'A records hold blocks cleanup.');
      // Keep the current draft, the live publication and every version still warming.
      // Older installs kept upload receipts even for linked photos. Expire them before
      // removing the last reference so an old receipt never becomes a new upload grant.
      if(requestPrincipal)await run('DELETE FROM photo_ownership WHERE photo IN (SELECT j.value FROM versions v,json_each(v.photos) j)');
      const pruned=await run(`DELETE FROM versions WHERE rowid IN (SELECT v.rowid FROM versions v
        WHERE ${eligible} LIMIT 50)`,draftOnly,now,now);
      // Legacy uploads acquire a grace period the first time maintenance runs.
      await run('INSERT OR IGNORE INTO photo_age SELECT id,? FROM photos WHERE id NOT IN (SELECT id FROM photo_age) LIMIT 50',now);
      const reserved=await all(`UPDATE photos SET ready=-1 WHERE id IN (
        SELECT p.id FROM photos p JOIN photo_age a ON a.id=p.id WHERE
          (p.ready=-1 OR a.created<?) AND NOT EXISTS (
            SELECT 1 FROM versions v, json_each(v.photos) j WHERE j.value=p.id)
        LIMIT 10) RETURNING id`,cutoff);
      let deleted=0;
      for (const photo of reserved) {
        try { await env.PHOTOS.delete(photo.id); }
        catch { fail(503,'Cleanup stopped. Some items may be gone. Check storage and retry cleanup.'); }
        const result=await db.batch([
          stmt('DELETE FROM photos WHERE id=? AND ready=-1',photo.id),
          stmt('DELETE FROM photo_age WHERE id=? AND NOT EXISTS(SELECT 1 FROM photos WHERE id=?)',photo.id,photo.id),
          ...(requestPrincipal?[stmt('DELETE FROM photo_ownership WHERE photo=? AND NOT EXISTS(SELECT 1 FROM photos WHERE id=?)',photo.id,photo.id)]:[])
        ]);
        deleted+=result[0].meta.changes;
      }
      if(requestPrincipal)await run(`DELETE FROM photo_ownership WHERE photo IN (
        SELECT o.photo FROM photo_ownership o WHERE NOT EXISTS(SELECT 1 FROM photos p WHERE p.id=o.photo) LIMIT 50)`);
      return output({versions:pruned.meta.changes,photos:deleted});
    }
    async function uploadInventory(){
      return await all(`SELECT v.apartment AS id,v.title,v.seq AS version,v.available,(SELECT COUNT(*) FROM json_each(v.photos)) AS photoCount,v.rowid AS recent,json_array_length(v.manifest,'$.rooms') AS viewpoints,
        (SELECT COUNT(DISTINCT COALESCE(json_extract(r.value,'$.roomName'),json_extract(r.value,'$.name'))) FROM json_each(v.manifest,'$.rooms') r) AS roomCount,
        EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment AND h.state=3) AS archived,
        NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment)
          AND EXISTS(SELECT 1 FROM versions p WHERE p.apartment=v.apartment AND p.available<?) AS published
        FROM versions v WHERE v.seq=(SELECT MAX(seq) FROM versions WHERE apartment=v.apartment)
          AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment AND h.state=2)
        ORDER BY v.title`,draftOnly);
    }
    if (method==='GET' && path==='/api/staff/dashboard') {
      const apartments=await uploadInventory();
      const shares=await all(`SELECT s.id,s.expires,s.revoked,CASE WHEN s.revoked IS NOT NULL THEN 'revoked'
        WHEN s.expires<=? THEN 'expired' ELSE 'active' END AS status,
        (SELECT json_group_array(p.apartment) FROM permissions p WHERE p.share=s.id) AS apartments
        FROM shares s ORDER BY s.expires DESC`,now);
      const invitations=shares.map(s=>({...s,apartments:JSON.parse(s.apartments)}));
      return output({apartments:requestPrincipal?visibleApartments(requestPrincipal,apartments):apartments,staffRole:account.role,shares:requestPrincipal?visibleInvitations(requestPrincipal,invitations):invitations});
    }
    async function selection(apartments) {
      if (!Array.isArray(apartments) || !apartments.length || apartments.length>25 || new Set(apartments).size!==apartments.length ||
          apartments.some(a=>typeof a!=='string'||!idPattern.test(a))) fail(400,'Select one or more apartments.');
      const records=await all(`SELECT DISTINCT apartment FROM versions WHERE available<? AND apartment IN (${apartments.map(()=>'?').join(',')})
        AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=versions.apartment)`,draftOnly,...apartments);
      if (records.length!==apartments.length) fail(400,'Select only published apartments.');
      return apartments;
    }
    if (method==='POST' && path==='/api/staff/shares') {
      const input=await json(request);
      if(input.expirationPreset){try{input.expires=shareExpiration(input.expirationPreset,now);}catch{fail(400,'Choose a valid expiration.');}}
      const apartments=await selection(input.apartments);
      if (Object.hasOwn(input,'passphrase') || Object.hasOwn(input,'code')) fail(400,'Guest access codes are generated by the server.');
      if (!Number.isSafeInteger(input.expires) || input.expires<=now) fail(400,'Choose a future expiration.');
      await throttle('create');
      const token=secret(), share=id(), salt=id();
      const {code,verifier}=invitationCode(env.GUEST_CODE_KEY,share,salt,input.wordCount);
      await db.batch([
        stmt('INSERT INTO shares(id,token,salt,verifier,expires) VALUES(?,?,?,?,?)',share,hash(token),salt,verifier,input.expires),
        ...apartments.map(a=>stmt('INSERT INTO permissions VALUES(?,?)',share,a))
      ]);
      return output({id:share,url:url.origin+'/guest#'+token,code,expires:input.expires},201);
    }
    const rotation=/^\/api\/staff\/shares\/([a-f0-9]{32})\/phrase$/.exec(path);
    if (method==='POST' && rotation) {
      await throttle('create');
      const {wordCount}=await json(request);
      const salt=id(), share=rotation[1];
      const {code,verifier}=invitationCode(env.GUEST_CODE_KEY,share,salt,wordCount);
      const result=await run(`UPDATE shares SET salt=?,verifier=?,revision=revision+1
        WHERE id=? AND expires>? AND revoked IS NULL`,salt,verifier,share,now);
      if (!result.meta.changes) fail(404,'Active share not found.');
      return output({code});
    }
    const edit=/^\/api\/staff\/shares\/([a-f0-9]{32})$/.exec(path);
    if (edit && ['PATCH','DELETE'].includes(method)) {
      const share=edit[1];
      // Current staff permission and apartment scope have already been checked.
      const existing=await one('SELECT revision,expires,revoked FROM shares WHERE id=?',share);
      if(method==='DELETE' && existing?.revoked!=null)return output({ok:true});
      if (!existing || existing.revoked!=null || existing.expires<=now) fail(404,'Active share not found.');
      if (method==='DELETE') {
        await run('UPDATE shares SET revoked=?,revision=revision+1 WHERE id=? AND revoked IS NULL',now,share);
      } else {
        const apartments=await selection((await json(request)).apartments);
        // Each statement is conditional on the same prior revision, changed last in this atomic batch.
        const guard='EXISTS(SELECT 1 FROM shares WHERE id=? AND revision=? AND expires>? AND revoked IS NULL)';
        const args=[share,existing.revision,Date.now()];
        const result=await db.batch([
          stmt(`DELETE FROM permissions WHERE share=? AND ${guard}`,share,...args),
          ...apartments.map(a=>stmt(`INSERT INTO permissions SELECT ?,? WHERE ${guard}`,share,a,...args)),
          stmt(`UPDATE shares SET revision=revision+1 WHERE id=? AND ${guard}`,share,...args)
        ]);
        if (!result.at(-1).meta.changes) fail(409,'This link changed. Refresh and try again.');
      }
      return output({ok:true});
    }
    fail(404,'Not found.');
  }
  if (method==='GET' && path==='/api/guest/catalog') {
    const share=await requireGuest();
    return output(await all(`SELECT v.apartment AS id,v.title FROM versions v JOIN permissions p ON p.apartment=v.apartment
      WHERE p.share=? AND v.seq=(SELECT MAX(seq) FROM versions WHERE apartment=v.apartment AND available<=?)
        AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment)
      ORDER BY v.title`,share,now));
  }
  const tour=/^\/(guest\/tour|api\/guest\/tours)\/([a-f0-9]{32})(?:\/(manifest|thumbnail|images\/([a-z0-9-]+)))?$/.exec(path);
  if (method==='GET' && tour) {
    const [,group,apartment,kind,room]=tour;
    // One primary query checks authorization and selects a published version in the same snapshot.
    const version=await one(`SELECT v.* FROM sessions g JOIN shares s ON s.id=g.share
      JOIN permissions p ON p.share=s.id JOIN versions v ON v.apartment=p.apartment
      WHERE g.token=? AND g.expires>? AND s.expires>? AND s.revoked IS NULL AND s.revision=g.revision
        AND v.apartment=? AND v.available<=?
        AND NOT EXISTS(SELECT 1 FROM apartment_visibility h WHERE h.apartment=v.apartment)
        ORDER BY v.seq DESC LIMIT 1`,cookie(request,'kv_guest'),now,now,apartment,now);
    if (!version) { await requireGuest(); fail(404,'Tour not found or preparing.'); }
    if (group==='guest/tour' && !kind) return asset('/viewer/index.html');
    if (group==='api/guest/tours' && kind) return tourAsset(version,kind==='thumbnail'?JSON.parse(version.manifest).startRoom:room,env,true,diag);
  }
  fail(404,'Not found.');
}

export async function tourAsset(version,room,env,guest=false,diag=null) {
  if (!version) fail(404,'Tour not found.');
  if (!room) { const tour=cleanTour(JSON.parse(version.manifest)); return output(guest?visitorManifest(tour):tour,200,{'X-Tour-Version':String(version.seq)}); }
  if(guest&&!publicationView(JSON.parse(version.manifest)).rooms.some(r=>r.id===room))fail(404,'Viewpoint is excluded.');
  const photos=JSON.parse(version.photos);
  if (!Object.hasOwn(photos,room)) fail(404,'Photo not found.');
  const work=()=>env.PHOTOS.get(photos[room],{type:guest?'arrayBuffer':'stream',cacheTtl:30});const value=await(diag?diag.time('storage',work):work());
  if (!value) return output({error:'Photo is still preparing. Retry shortly.'},503,{'Retry-After':'30'});
  let body=value;
  if(guest){
    try{body=cleanJpeg(new Uint8Array(value));}
    catch{fail(422,'This photo cannot be prepared for guest viewing. Ask staff to replace it.');}
  }
  return new Response(body,{headers:{...headers,'Content-Type':'image/jpeg'}});
}
