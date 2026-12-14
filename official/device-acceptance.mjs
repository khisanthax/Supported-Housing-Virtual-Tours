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
  assert.equal(r.status,status,url+' '+(status===r.status?'':await r.text()));
  return r;
 };
 await call('official/enroll',200,{username:'owner',password,code});
 const admin=(await call('staff/sign-in',200,{username:'owner',password})).headers.get('set-cookie').split(';')[0];
 const account=action=>call('staff/accounts',200,{username:'tester',action},admin,'PATCH');
 await call('staff/accounts',201,{username:'tester',password,role:'editor'},admin);
 const tour=JSON.parse(await readFile(join(root,'cloudflare/sample.json'),'utf8')),photos={};
 for(const room of tour.rooms){
  const bytes=await readFile(join(root,'cloudflare/sample-images',room.id+'.jpg'));
  photos[room.id]=(await (await call('staff/photos',201,bytes,admin)).json()).id;
 }
 const {id}=await(await call('staff/apartments',201,{tour,photos},admin)).json();
 const policy=(apartments,expectedRevision)=>call('staff/uac',200,{key:'user:tester',value:{scope:{mode:'selected',apartments},overrides:{'offline.download':'allow','backup.export':'allow'}},expectedRevision},admin,'PUT');
 await policy([id],0);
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
  await p.locator('.gallery-card').first().waitFor();
  return p;
 }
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
} finally {
 await browser?.close();server?.close();await mf?.dispose();
 await rm(path,{recursive:true,force:true});
}
