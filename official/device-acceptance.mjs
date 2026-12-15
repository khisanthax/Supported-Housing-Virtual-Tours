import {appCode} from '../tests/synthetic-totp.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {chromium} from 'playwright';
import {createServer} from 'node:http';

const root=resolve(process.env.LT360_ACCEPTANCE_ROOT ?? resolve(import.meta.dirname,'..'));
const path=await mkdtemp(join(tmpdir(),'lt360-official-'));
const assets=join(root,'cloudflare','generated');
const cfg=JSON.parse(await readFile(join(root,'wrangler.jsonc'),'utf8'));
const vars=cfg.vars;
const origin='https://synthetic-agency.test-account.workers.dev';
const code=randomBytes(32).toString('base64url');
const password='Synthetic setup test password only';
const bundle=join(path,'bundle');
const migrationPath=join(root,'official','migrations');
const migrations=(await readdir(migrationPath)).sort();
const dbName=cfg.d1_databases[0].database_id;
const kv=cfg.kv_namespaces[0].id;
const wrangler=(...args)=>execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args],{
  cwd:root,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_PATH:join(path,'wrangler.log')},
  encoding:'utf8',windowsHide:true
});
const assetApi=async request=>{
  const asset=resolve(assets,'.'+new URL(request.url).pathname);
  if (!asset.startsWith(assets+sep))return new Response(null,{status:404});
  try{return new Response(await readFile(asset),{headers:{'Content-Type':asset.endsWith('.js')?'text/javascript':asset.endsWith('.css')?'text/css':asset.endsWith('.png')?'image/png':'text/html'}});}
  catch{return new Response(null,{status:404});}
};
const runtime=(releaseCode,bindings)=>{
  return new Miniflare(convertV4MiniflareOptions({workers:[{
    name:'official','modules':true,script:releaseCode,compatibilityDate:cfg.compatibility_date,
    compatibilityFlags:cfg.compatibility_flags,bindings,
    d1Databases:{DB:dbName},kvNamespaces:{PHOTOS:kv},
    durableObjects:{STAFF_LOGIN:{className:'StaffLogin',useSQLite:true}},
    serviceBindings:{ASSETS:assetApi}
  }]}));
};
const prepare=async db=>{
  for (const name of migrations) {
    const sql=(await readFile(join(migrationPath,name),'utf8')).replace(/^\s*--.*$/gm,'').replace(/\r?\n/g,' ');
    await db.exec(sql);
  }
};
// Use loopback so Chromium can install the actual service worker and go offline.
// All traffic stays on this computer. The bundle sees a synthetic agency origin.
let mf,browser,server;
try {
 await mkdir(bundle);
 wrangler('deploy','--dry-run','--config','wrangler.jsonc','--outdir',bundle);
 mf=runtime(await readFile(join(bundle,'worker.js'),'utf8'),{...vars,TEMPORARY_ADMIN_PASSWORD:code});
 const db=await mf.getD1Database('DB');
 await prepare(db);
 const call=async(url,status,body,cookie='',method=body?'POST':'GET')=>{
  const jpeg=Buffer.isBuffer(body);
  const r=await mf.dispatchFetch(origin+'/api/'+url,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':jpeg?'image/jpeg':'application/json'},body:jpeg?body:JSON.stringify(body)});
  assert.equal(r.status,status,url+' returned '+r.status);
  return r;
 };
 await call('official/enroll',200,{username:'owner',password,code});
 const startOwner=await (await call('staff/sign-in',202,{username:'owner',password})).json();
 const firstOwner=await call('staff/sign-in',200,{ticket:startOwner.ticket,code:appCode(startOwner.setup)});
 const ownerCodes=(await firstOwner.json()).issued;
 const admin=firstOwner.headers.get('set-cookie').split(';')[0];
 const account=action=>call('staff/accounts',200,{username:'tester',action},admin,'PATCH');
 const onboarding=process.argv.find(a=>a.startsWith('--onboard='))?.split('=')[1];
 if (!onboarding) {
  const issued=await call('staff/accounts',201,{username:'tester',role:'editor'},admin);
  await call('staff/sign-in',200,{username:'tester',password:(await issued.json()).temporaryPassword,newPassword:password,confirmation:password});
 }
 const tour=JSON.parse(await readFile(join(root,'cloudflare/sample.json'),'utf8')),photos={};
 for(const room of tour.rooms){
  const bytes=await readFile(join(root,'cloudflare/sample-images',room.id+'.jpg'));
  photos[room.id]=(await (await call('staff/photos',201,bytes,admin)).json()).id;
 }
 const {id}=await(await call('staff/apartments',201,{tour,photos},admin)).json();
 const policy=(apartments,expectedRevision)=>call('staff/uac',200,{key:'user:tester',value:{scope:{mode:'selected',apartments},overrides:{'offline.download':'allow','backup.export':'allow'}},expectedRevision},admin,'PUT');
 if(!onboarding)await policy([id],0);
 const errors=[];
 server=createServer(async(req,res)=>{
  try{
   if(req.headers.host!==new URL(site).host||req.headers.origin&&req.headers.origin!==site){res.writeHead(403);res.end();return;}
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const response=await mf.dispatchFetch(origin+req.url,{method:req.method,redirect:'manual',headers:{Origin:origin,Cookie:req.headers.cookie||'','Content-Type':req.headers['content-type']||'application/json'},body:chunks.length?Buffer.concat(chunks):undefined});
   const headers=Object.fromEntries(response.headers);
   delete headers['content-length'];delete headers['content-encoding'];
   res.writeHead(response.status,headers);res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){errors.push(error.message);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const site='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({args:['--enable-unsafe-swiftshader','--disable-background-networking']});
 async function open(username){
  const p=await browser.newPage();
  p.on('pageerror',e=>{console.error(e.message);errors.push(e.message);});
  p.setDefaultTimeout(12000);
  await p.goto(site+'/staff');
  await p.locator('[name=username]').fill(username);
  await p.locator('[name=passphrase]').fill(password);
  await p.locator('#sign-in button').click();
  if(username==='owner'){
    await p.locator('#factor-code').fill(ownerCodes.pop());
    await p.getByText('Verify code',{exact:true}).click();
    await p.getByText('Get one replacement code').click();
    await p.locator('#factor-values').waitFor();
    assert.equal((await p.locator('#factor-values').textContent()).length,39);
    await p.locator('#factor-actions').getByText('Done').click();
  }
  await p.locator('.gallery-card').first().waitFor();
  return p;
 }
 if (onboarding) {
  assert.ok(['editor','administrator'].includes(onboarding));
  const owner=await open('owner');
  const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  phone.setDefaultTimeout(12000);
  phone.on('pageerror',e=>errors.push(e.message));
  // Exercise the copy control without putting test credentials on the host clipboard.
  await owner.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{
    value:{writeText:async text=>{window.copied=text;}}
  }));
  await owner.locator('#staff-accounts').click();
  await owner.locator('#second-notice').waitFor();
  await owner.locator('#create [name=username]').fill('tester');
  await owner.locator('#create [name=role]').selectOption(onboarding);
  await owner.locator('#create button').click();
  async function receipt(){
    await owner.locator('#receipt').waitFor();
    const value=await owner.locator('#one-time').textContent();
    assert.ok(value && value.length===35);
    await owner.locator('#copy-temp').click();
    await owner.getByText(/Copied\. Share/).waitFor();
    assert.ok(await owner.evaluate(s=>{const ok=window.copied===s;delete window.copied;return ok;},value));
    await owner.locator('#dismiss').click();
    assert.equal(await owner.locator('#one-time').textContent(),'');
    return value;
  }
  const temp=await receipt();
  await owner.reload();
  await owner.getByText(/tester.*Needs a private password/).waitFor();
  assert.ok(!(await owner.content()).includes(temp));
  const signIn=async pass=>{
    await phone.goto(site+'/staff');
    await phone.locator('#sign-in [name=username]').fill('tester');
    await phone.locator('[name=passphrase]').fill(pass);
    await phone.locator('#sign-in button').click();
    await phone.locator('#choose').waitFor();
    assert.equal(await phone.evaluate(async()=> (await fetch('/api/staff/me')).status),401);
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  };
  let spare,protectedFile;
  const filePassword=randomBytes(20).toString("hex");
  let fileSecretSent=false;
  phone.on("request",r=>{if(r.postData()?.includes(filePassword))fileSecretSent=true;});
  const finish=async pw=>{
    await phone.locator('#choose [name=newPassword]').fill(pw);
    await phone.locator('#choose [name=confirmation]').fill(pw);
    await phone.getByRole('button',{name:'Save and sign in'}).click();
    if(onboarding==='administrator'){
      const setup=!spare;
      await phone.locator('#factor-code').waitFor();
      if(setup){
        await phone.locator('#factor-step summary').click();
        assert.ok(await phone.locator('canvas#factor-qr').evaluate(c=>!c.hidden&&c.width>200));
      }
      if(setup)await phone.locator('#factor-code').fill(appCode(await phone.locator('#factor-key').textContent()));
      else{
        await phone.getByText('Open saved codes').click();
        const file=phone.locator('#factor-step [type=file]');
        const unlock=async (buffer,pass)=>{
          await file.setInputFiles({name:'saved.lt360codes',mimeType:'application/octet-stream',buffer});
          await phone.getByLabel('File password',{exact:true}).fill(pass);
          await phone.getByText('Unlock file',{exact:true}).click();
        };
        await unlock(protectedFile,filePassword+'wrong');
        await phone.getByText(/Could not open this file/).waitFor();
        const corrupt=Buffer.from(protectedFile);corrupt[corrupt.length-1]^=1;
        await unlock(corrupt,filePassword);
        await phone.locator('#factor-step details button:enabled').first().waitFor();
        await phone.getByText(/Could not open this file/).waitFor();
        assert.equal(await phone.getByText(/Use code 1/).count(),0);
        await unlock(protectedFile,filePassword);
        await phone.getByText(/Use code 1/).click();
        assert.ok(await phone.locator('#factor-code').inputValue()===spare);
      }
      await phone.getByText('Verify code',{exact:true}).click();
      if(setup){
        await phone.locator('#factor-values').waitFor();
        const list=(await phone.locator('#factor-values').textContent()).split('\n');
        assert.equal(list.length,8);
        spare=list[0];
        assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        const wait=phone.waitForEvent('download');
        await phone.getByText('Download codes').click();
        await phone.getByLabel('File password',{exact:true}).fill(filePassword);
        await phone.getByLabel('Repeat file password').fill(filePassword);
        await phone.getByText('Save encrypted file').click();
        const receiptFile=await wait;
        protectedFile=await readFile(await receiptFile.path());
        assert.ok(!list.some(s=>protectedFile.includes(s))&&!protectedFile.includes(filePassword));
        await phone.locator('#factor-actions').getByText('Done').click();
      }else await phone.getByText('Do this later').click();
    }
    await phone.locator('#change-password').waitFor();
    assert.equal(await phone.evaluate(async()=> (await fetch('/api/staff/accounts')).status),onboarding==='administrator'?200:403);
  };
  const fresh=()=>randomBytes(20).toString('hex');
  const chosen=fresh(),again=fresh();
  await signIn(temp);
  await signIn(temp); // Abandon the first challenge and start over.
  await finish(chosen);
  if(onboarding==='administrator'){
    await owner.reload();
    await owner.getByText(/tester.*App set up/).waitFor();
    assert.ok(await owner.locator('#second-notice').isHidden());
  }
  await phone.locator('#change-password').click();
  await phone.locator('#personal [name=password]').fill(chosen);
  await phone.locator('#personal [name=newPassword]').fill(again);
  await phone.locator('#personal [name=confirmation]').fill(again);
  await phone.getByRole('button',{name:'Save password'}).click();
  await phone.getByText(/Password saved/).waitFor();
  assert.equal(await phone.evaluate(async()=> (await fetch('/api/staff/me')).status),200);
  owner.once('dialog',d=>d.accept());
  await owner.locator('#manage button').click();
  const replacement=await receipt();
  assert.ok(replacement!==temp);
  assert.equal(await phone.evaluate(async()=> (await fetch('/api/staff/me')).status),401);
  await signIn(replacement);
  const last=fresh();
  await finish(last);
  await phone.locator('#account-security').click();
  await phone.locator('#factor-step [name=password]').waitFor();
  if(onboarding==='editor'){
    await phone.locator('#factor-step [name=password]').fill(last);
    await phone.getByText('Set up authenticator',{exact:true}).click();
    await phone.locator('#factor-code').waitFor();
    await phone.locator('#factor-code').fill(appCode(await phone.locator('#factor-key').textContent()));
    await phone.getByText('Verify code',{exact:true}).click();
    await phone.locator('#factor-values').waitFor();
    await phone.locator('#factor-actions').getByText('Done').click();
    await phone.locator('#account-security').waitFor();
  }else{
    assert.ok((await phone.locator('#factor-step').textContent()).includes('7 unused'));
    await phone.locator('#factor-actions').getByText('Cancel').click();
  }
  assert.equal(fileSecretSent,false);
  assert.ok(await phone.evaluate(()=>localStorage.length===0 && sessionStorage.length===0));
  assert.deepEqual(errors,[]);
  console.log('PASS',onboarding,'desktop issuance, simulated copy, mobile restart, private password, self-change, reset and access');
 } else {
  const a=await open('tester'),b=await open('tester');
  const status=(p,url)=>p.evaluate(async url=>(await fetch('/api/staff/'+url)).status,url);
  assert.equal(await status(b,'accounts'),403);
  assert.equal(await status(b,'drafts/'+id),200);
  const unlock=async()=>{
   await a.locator('#offline-pass').fill('Synthetic device passphrase only');
   await a.locator('#offline-unlock-button').click();
   await a.locator('#offline-library').waitFor();
  };
  async function download(){
   await a.locator('input[value="'+id+'"]').check();
   await a.getByRole('button',{name:'Download selected',exact:true}).click();
   await a.getByText('Download verified. Ready Offline.',{exact:true}).waitFor();
  }
  const check=()=>a.evaluate(()=>window.dispatchEvent(new Event('online')));
  const empty=()=>a.waitForFunction(async()=>!(await (await import('/offline/offline-store.js')).storage('getAll')).some(r=>r.id));
  await a.clock.install();
  await a.goto(site+'/offline/');
  await unlock();await download();
  const vault=await a.evaluate(async id=>{
   const store=await import('/offline/offline-store.js'),r=await store.storage('get',id);
   return [Object.values(r.images).every(img=>img.ciphertext instanceof Blob),r.manifest.ciphertext instanceof Blob,
     !JSON.stringify(r).includes('Willow'),(await Promise.all((await caches.keys()).map(async k=>(await(await caches.open(k)).keys()).every(r=>new URL(r.url).pathname.startsWith('/offline/'))))).every(Boolean)];
  },id);
  assert.deepEqual(vault,[true,true,true,true]);
  console.log('PASS two isolated logins, staff role, encrypted images and manifest, shell-only cache');
  // Rotate the site rule while this package is installed. A new grant must
  // never extend the life of the old copy.
  await call('staff/uac',200,{key:'site:offline',value:{hours:1},expectedRevision:0},admin,'PUT');
  await check();await empty();
  await a.locator('#offline-unlock').waitFor();
  await unlock();await download();
  await policy([],1);
  assert.equal(await status(b,'drafts/'+id),403);
  await check();await empty();
  await policy([id],2);await check();await download();
  await a.context().setOffline(true);
  await a.reload();
  await a.getByText('Offline',{exact:true}).waitFor();
  await unlock();
  await a.getByRole('button',{name:'Open '+tour.title}).click();
  await a.locator('#room-tabs button').first().waitFor();
  await a.clock.fastForward(301000);
  await a.locator('#offline-unlock').waitFor();
  assert.equal(await a.locator('#room-tabs button').count(),0);
  await account('disable');
  for(const url of ['dashboard','drafts/'+id,'offline','tours/'+id+'/manifest','tours/'+id+'/images/living'])assert.equal(await status(b,url),401);
  await unlock();
  await a.getByRole('button',{name:'Open '+tour.title}).click();
  await a.locator('#room-tabs button').first().waitFor();
  console.log('PASS scope withdrawal, offline reload, idle lock, disconnected copy usable while server refuses access');
  await a.context().setOffline(false);
  await check();await empty();
  await a.getByText('Online · Staff sign-in required',{exact:true}).waitFor();
  assert.equal(await a.locator('#room-tabs button').count(),0);
  await account('enable');
  for(const p of [a,b])assert.equal(await status(p,'dashboard'),401);
  const c=await open('tester');
  await c.goto(site+'/offline/');
  await c.locator('#offline-pass').fill('Temporary offline test passphrase');
  await c.locator('#offline-unlock-button').click();
  await c.locator('input[value="'+id+'"]').check();
  await c.getByRole('button',{name:'Download selected',exact:true}).click();
  await c.getByText('Download verified. Ready Offline.',{exact:true}).waitFor();
  await c.context().setOffline(true);
  await c.evaluate(()=>{const now=Date.now();Date.now=()=>now+3700000;});
  await c.locator('#offline-lock').click();
  await c.locator('#offline-pass').fill('Temporary offline test passphrase');
  await c.locator('#offline-unlock-button').click();
  await c.locator('#offline-library').waitFor();
  assert.equal(await c.locator('#offline-saved li').count(),0);
  await c.context().setOffline(false);
  await c.goto(site+'/staff');
  await c.locator('#sign-out').click();
  await c.locator('#sign-in').waitFor();
  assert.equal(await c.evaluate(async()=> (await(await import('/offline/offline-store.js')).storage('getAll')).length),0);
  console.log('PASS policy rotation, expired package purge and sign-out');
  const owner=await open('owner');
  owner.on('dialog',d=>d.accept());
  await owner.getByText('Backups and storage',{exact:true}).click();
  await owner.locator('#cleanup').click();
  await owner.locator('#message').filter({hasText:'This batch erased'}).waitFor();
  await owner.locator('#staff-accounts').click();
  await owner.locator('a[href="/staff/uac"]').first().click();
  await owner.getByText('Device and storage',{exact:true}).click();
  await owner.getByLabel(/Offline hours/).fill('0');
  await owner.getByText('Save offline limit',{exact:true}).click();
  await owner.getByText(/Permissions saved/).waitFor();
  assert.equal(await status(owner,'offline'),403);
  assert.deepEqual(errors,[]);
  console.log('PASS reconnect purge, old sessions still denied, Gallery cleanup, site offline switch');
 }
} finally {
 await browser?.close();server?.close();await mf?.dispose();
 await rm(path,{recursive:true,force:true});
}
