import {cleanJpeg} from '../dist/photo-privacy.js';
// Local-only acceptance. Input is the owner's synthetic six-room fixture.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir,readdir} from 'node:fs/promises';
import {join,resolve,extname,sep} from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {chromium} from 'playwright';
import {encryptBackup,decryptBackup} from '../dist/encrypted-backup.js';
import {unzipSync} from '../dist/vendor/backup-crypto.js';
import {inspectJpeg} from '../dist/tour-package.js';
const [archive,output]=process.argv.slice(2);
if(!archive||!output) throw Error('Supply the six-room ZIP and a private local output folder.');
const root=resolve(process.env.LT360_ACCEPTANCE_ROOT ?? resolve(import.meta.dirname,'..'));
await mkdir(output,{recursive:true});
const run=await mkdtemp(join(resolve(output),'acceptance-'));
const cfg=JSON.parse(await readFile(join(root,'wrangler.jsonc'),'utf8'));
const assets=join(root,'cloudflare','generated');
const origin='https://synthetic-six.local-test.workers.dev';
const names=['Entrance','Living Room','Dining Room','Kitchen','Bedroom','Bathroom'];
const files=unzipSync(new Uint8Array(await readFile(archive)));
assert.deepEqual(Object.keys(files).sort(),['01_entrance.jpg','02_living_room.jpg','03_dining_room.jpg','04_kitchen.jpg','05_bedroom.jpg','06_bathroom.jpg','README.json']);
const tour={id:'six-room-sample',title:'Six-room sample apartment',subtitle:'Synthetic functional test',startRoom:'entrance',rooms:[]};
const images=new Map();
for(const [i,name] of names.entries()){
  const id=name.toLowerCase().replaceAll(' ','-');
  const file=String(i+1).padStart(2,'0')+'_'+id.replaceAll('-','_')+'.jpg';
  const image=new Blob([files[file]],{type:'image/jpeg'});
  assert.deepEqual(await inspectJpeg(image),{width:1774,height:887});
  const row=JSON.parse(new TextDecoder().decode(files['README.json'])).images[i];
  assert.equal(row.name,file);assert.equal(row.bytes,image.size);
  assert.equal(createHash('sha256').update(files[file]).digest('hex'),row.sha256);
  // A private source comment exercises the full backup and guest delivery paths.
  const label=Buffer.from('synthetic-private-camera-note');
  images.set(id,id==='entrance'?new Blob([image.slice(0,2),Uint8Array.of(255,254,0,label.length+2),label,image.slice(2)],{type:'image/jpeg'}):image);
  tour.rooms.push({id,name,image:'images/'+id+'.jpg',initialView:{yaw:0,pitch:0,fov:1.45},links:[]});
}
// Door centers in the 400 x 200 inspection sheet, measured per panorama.
const doors=[[0,20,105,1,367,103],[1,50,102,2,44,104],[2,312,101,3,380,103],[0,354,102,4,343,108],[2,356,104,5,52,108]];
doors.forEach(([a,x,y,b,xx,yy],i)=>{
  for(const [from,to,u,v] of [[a,b,x,y],[b,a,xx,yy]]){
    const yaw=(u/400-.5)*2*Math.PI,pitch=(v/200-.5)*Math.PI;
    tour.rooms[from].links.push({target:tour.rooms[to].id,yaw,pitch,pairId:'door-'+(i+1)});
    if(tour.rooms[from].links.length===1)tour.rooms[from].initialView.yaw=yaw;
  }
});
const pw=randomBytes(24).toString('base64url');
const encrypted=await encryptBackup({tour,images},pw);
await writeFile(join(run,'six-room.shtour.zip'),Buffer.from(await encrypted.arrayBuffer()));
await writeFile(join(run,'local-backup-password.txt'),pw,{mode:0o600});
await assert.rejects(decryptBackup(encrypted,pw+'x'));
const restored=await decryptBackup(encrypted,pw);
assert.deepEqual(restored.tour,tour);
for(const [id,img] of images)assert.deepEqual(Buffer.from(await restored.images.get(id).arrayBuffer()),Buffer.from(cleanJpeg(new Uint8Array(await img.arrayBuffer()))));
const bundle=join(run,'bundle');
execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--config','wrangler.jsonc','--outdir',bundle],{cwd:root,windowsHide:true,stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
const key=randomBytes(32).toString('hex');
const config=convertV4MiniflareOptions({resourcePersistencePath:join(run,'private-state'),workers:[{name:'six',modules:true,script:await readFile(join(bundle,'worker.js'),'utf8'),compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags,bindings:{...cfg.vars,LT360_INSTALL_KEY:key},d1Databases:{DB:cfg.d1_databases[0].database_id},kvNamespaces:{PHOTOS:cfg.kv_namespaces[0].id},durableObjects:{STAFF_LOGIN:{className:'StaffLogin',useSQLite:true}},serviceBindings:{ASSETS:async req=>{
  const file=resolve(assets,'.'+new URL(req.url).pathname);
  if(!file.startsWith(assets+sep))return new Response(null,{status:404});
  const mime={'.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
  try{return new Response(await readFile(file),{headers:{'Content-Type':mime[extname(file)]||'text/html'}});}catch{return new Response(null,{status:404});}
}}}]});
let mf=new Miniflare(config),browser;
try{
const db=await mf.getD1Database('DB');
for(const file of (await readdir(join(root,'official/migrations'))).sort())await db.exec((await readFile(join(root,'official/migrations',file),'utf8')).replace(/^\s*--.*$/gm,'').replace(/\r?\n/g,' '));
const api=async(path,status,{method='GET',body,cookie='',operation}={})=>{
  const jpeg=body instanceof Blob;
  const res=await mf.dispatchFetch(origin+path,{method,redirect:'manual',headers:{Origin:origin,Cookie:cookie,'Content-Type':jpeg?'image/jpeg':'application/json',...(operation?{'Idempotency-Key':operation}:{})},...(body===undefined?{}:{body:jpeg?await body.arrayBuffer():JSON.stringify(body)})});
  assert.equal(res.status,status,path+' '+(res.status===status?'':await res.text()));return res;
};
const password=randomBytes(24).toString('hex');
await api('/api/official/enroll',200,{method:'POST',body:{code:key,username:'owner',password}});
const {appCode}=await import('../tests/synthetic-totp.mjs');
let reserve=[];
const login=async username=>{
 const {ticket,setup}=await (await api('/api/staff/sign-in',202,{method:'POST',body:{username,password}})).json();
 const reply=await api('/api/staff/sign-in',200,{method:'POST',body:{ticket,code:setup?appCode(setup):reserve.pop()}});
 if(setup)reserve=(await reply.json()).issued;
 return reply.headers.get('set-cookie').split(';')[0];
};
const cookie=await login('owner');
const creation=await api('/api/staff/accounts',201,{method:'POST',cookie,body:{username:'tester',role:'editor'}});
const firstSignIn=await api('/api/staff/sign-in',200,{method:'POST',body:{username:'tester',password:(await creation.json()).temporaryPassword,newPassword:password,confirmation:password}});
const editorCookie=firstSignIn.headers.get('set-cookie').split(';')[0];
await api('/api/staff/accounts',403,{cookie:editorCookie});
const photos={};
for(const [id,body] of images){
  const args={method:'POST',cookie,body,operation:randomUUID().replaceAll('-','')};
  const first=await (await api('/api/staff/photos',201,args)).json();
  assert.equal((await (await api('/api/staff/photos',201,args)).json()).id,first.id);
  photos[id]=first.id;
}
const save={method:'POST',cookie,operation:randomUUID().replaceAll('-',''),body:{tour,photos,draft:true}};
const apartment=await(await api('/api/staff/apartments',201,save)).json();
assert.equal((await(await api('/api/staff/apartments',201,save)).json()).id,apartment.id);
const path='/api/staff/drafts/'+apartment.id;
assert.deepEqual((await(await api(path,200,{cookie})).json()).tour,tour);
const restoredPhotos={};
for(const [id,body] of restored.images) restoredPhotos[id]=(await(await api('/api/staff/photos',201,{method:'POST',cookie,body})).json()).id;
const copy=await(await api('/api/staff/apartments',201,{method:'POST',cookie,body:{tour:restored.tour,photos:restoredPhotos,draft:true}})).json();
assert.notEqual(copy.id,apartment.id);
for(const room of tour.rooms){
 const r=await api('/api/staff/tours/'+copy.id+'/images/'+room.id+'?version=1',200,{cookie});
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(await restored.images.get(room.id).arrayBuffer()));
}
await api('/api/staff/apartments/'+apartment.id,200,{cookie,method:'PATCH',body:{action:'publish',privacyReviewed:true,expectedVersion:1}});
await db.prepare('UPDATE versions SET available=0 WHERE apartment=?').bind(apartment.id).run();
const share=await(await api('/api/staff/shares',201,{method:'POST',cookie,body:{apartments:[apartment.id],expires:Date.now()+600000,wordCount:3}})).json();
const unlocked=await api('/api/guest/unlock',200,{method:'POST',body:{token:new URL(share.url).hash.slice(1),code:share.code}});
const guest=unlocked.headers.get('set-cookie').split(';')[0];
assert.deepEqual((await(await api('/api/guest/catalog',200,{cookie:guest})).json()).map(x=>x.id),[apartment.id]);
await api(path,401,{cookie:guest});
for(const route of ['thumbnail','images/entrance']){
 const bytes=Buffer.from(await(await api('/api/guest/tours/'+apartment.id+'/'+route,200,{cookie:guest})).arrayBuffer());
 assert.equal(bytes.includes(Buffer.from('synthetic-private-camera-note')),false);
 assert.deepEqual(await inspectJpeg(new Blob([bytes])),{width:1774,height:887});
}
await api('/api/guest/tours/'+copy.id+'/images/entrance',404,{cookie:guest});
await api('/api/staff/apartments',409,{...save,body:{...save.body,tour:{...tour,title:'Changed retry payload'}}});
browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:412,height:915}});
page.on('pageerror',e=>console.error('browser:',e.message));
let faults=0,catalogFailures=2;
await page.route('**/*',async route=>{
 const r=route.request();if(new URL(r.url()).origin!==origin)return route.abort();
 if(r.url().endsWith('/api/guest/catalog')&&catalogFailures>0){catalogFailures--;return route.fulfill({status:503,body:'Temporary outage'});}
 if(r.url().endsWith('/images/living-room')&&faults>0){faults--;return route.fulfill({status:503,body:'Temporarily unavailable'});}
 const reply=await mf.dispatchFetch(r.url(),{method:r.method(),headers:{...await r.allHeaders(),Cookie:guest},redirect:'manual'});
 return route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body:Buffer.from(await reply.arrayBuffer())});
});
await page.goto(origin+'/guest');
await page.getByRole('button',{name:'Try again'}).click();
await page.locator('a.apartment').click();
const here=async id=>page.waitForFunction(id=>location.hash==='#'+id&&document.querySelector('#loading').hidden,id,{timeout:10000});
await here('entrance');
const door=async id=>{
 const room=tour.rooms.find(r=>r.id===id);
 const target=page.locator('[aria-label="Go to '+room.name+'"] .hotspot-arrow');
 await page.locator('#pano').focus();
 for(let turn=0;turn<36;turn++){
   const visible=await target.evaluate(el=>{
     const box=el.getBoundingClientRect();
     return box.width>0 && el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
   });
   if(visible){await target.click({timeout:2000});return;}
   await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 }
 throw Error('Unable to reach visible arrow to '+room.name);
};
faults=2;await door('living-room');await page.getByRole('button',{name:'Try again'}).waitFor();
assert.equal(await page.locator('#scene-name').textContent(),'Entrance');
await page.screenshot({path:join(run,'guest-interrupted.png')});
await page.getByRole('button',{name:'Try again'}).click();await here('living-room');
for(const id of ['dining-room','kitchen','dining-room','bathroom','dining-room','living-room','entrance','bedroom','entrance']){await door(id);await here(id);}
await page.screenshot({path:join(run,'guest-entrance.png')});
// Exercise the normal guided editor on the restored, unpublished copy.
const staff=await browser.newPage({viewport:{width:1280,height:800}});
staff.on('pageerror',e=>console.error('editor:',e.message));
let lostReplies=2;
await staff.route('**/*',async route=>{
 const r=route.request();if(new URL(r.url()).origin!==origin)return route.abort();
 const reply=await mf.dispatchFetch(r.url(),{method:r.method(),headers:{...await r.allHeaders(),Cookie:cookie},redirect:'manual',...(r.postDataBuffer()?{body:r.postDataBuffer()}:{})});
 const body=Buffer.from(await reply.arrayBuffer());
 if(r.method()==='POST'&&r.url().endsWith('/api/staff/apartments')&&reply.ok&&lostReplies>0){lostReplies--;return route.fulfill({status:503,body:'connection interrupted after commit'});}
 return route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body});
});
await staff.goto(origin+'/staff');
await staff.locator('details:has(#cleanup) > summary').click();
staff.once('dialog',dialog=>dialog.accept());
const cleanup=staff.waitForResponse(r=>r.url().endsWith('/api/staff/cleanup'));
await staff.locator('#cleanup').click();
assert.equal((await cleanup).status(),200);
await staff.goto(origin+'/staff/editor/?apartment='+copy.id);
const title=staff.locator('#guide-title');
await staff.waitForFunction(()=>document.querySelector('#guide-title')?.value==='Six-room sample apartment');
await title.fill('Six-room restored preview');await title.press('Tab');
await staff.getByRole('button',{name:'Retry saving'}).click();
await staff.waitForFunction(()=>document.querySelector('#guide-title')?.value==='Six-room restored preview' && !document.querySelector('#guide-title').disabled);
await staff.reload();
await staff.waitForFunction(()=>document.querySelector('#guide-title')?.value==='Six-room restored preview');
const persisted=await(await api('/api/staff/drafts/'+copy.id,200,{cookie})).json();
assert.equal(persisted.revision,2);
await staff.locator('#guide-steps button').nth(3).click();
await staff.waitForFunction(()=>document.querySelector('#scene-name')?.textContent==='Entrance' && !document.querySelector('#guide-viewer').hidden);
await staff.screenshot({path:join(run,'staff-preview.png')});
const newer={...persisted.tour,title:'A colleague saved a newer version'};
await api('/api/staff/apartments',201,{method:'POST',cookie,body:{tour:newer,replacement:copy.id,expectedVersion:2,photos:restoredPhotos}});
await title.fill('Pending conflicting edit');await title.press('Tab');
await staff.getByRole('button',{name:'Back up unsaved edit'}).waitFor();
assert.equal((await(await api('/api/staff/drafts/'+copy.id,200,{cookie})).json()).tour.title,newer.title);
await staff.getByRole('button',{name:'Open latest draft'}).waitFor();
// A scoped creator must retain access even if the create response was lost.
const policy={overrides:{'apartment.create':'allow','apartment.edit':'allow'},scope:{mode:'selected',apartments:[copy.id]}};
await db.prepare('INSERT INTO uac_policy(key,value,changed_by,changed_at) VALUES(?,?,?,?)').bind('user:tester',JSON.stringify(policy),'owner',Date.now()).run();
const scoped={method:'POST',cookie:editorCookie,operation:randomUUID().replaceAll('-',''),body:{tour,photos:restoredPhotos,draft:true}};
const own=await(await api('/api/staff/apartments',201,scoped)).json();
assert.equal((await(await api('/api/staff/apartments',201,scoped)).json()).id,own.id);
await api('/api/staff/drafts/'+own.id,200,{cookie:editorCookie});
await api('/api/staff/drafts/'+apartment.id,403,{cookie:editorCookie});
await api('/api/staff/shares/'+share.id,200,{method:'DELETE',cookie});
for(const suffix of ['/catalog','/tours/'+apartment.id+'/manifest','/tours/'+apartment.id+'/images/entrance'])await api('/api/guest'+suffix,401,{cookie:guest});
if(new URL(page.url()).pathname!=='/guest'){
 try{await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));}
 catch(error){if(!error.message.includes('Execution context was destroyed'))throw error;}
}
await page.waitForURL(origin+'/guest');
// Reconnect a vault containing a retained and a withdrawn apartment. The
// service's real authenticated catalog determines which encrypted record survives.
await staff.evaluate(async ids=>{
 const {openVault,seal,storage}=await import('/offline/offline-store.js');
 const key=await openVault('Synthetic offline recovery check',true);
 for(const id of ids)await storage('put',{id,photo:await seal(key,new Uint8Array([1,2,3]),id)},id);
},[own.id,apartment.id]);
await api('/api/staff/apartments/'+own.id,200,{cookie,method:'PATCH',body:{action:'remove',expectedVersion:1}});
for(const suffix of ['tours/'+own.id+'/thumbnail','tours/'+own.id+'/images/entrance','offline/'+own.id+'/manifest'])await api('/api/staff/'+suffix,404,{cookie});
await staff.goto(origin+'/offline/');
await staff.waitForFunction(async id=>!(await(await import('/offline/offline-store.js')).storage('get',id)),own.id);
assert.ok(await staff.evaluate(async id=>!!(await(await import('/offline/offline-store.js')).storage('get',id)),apartment.id));
assert.deepEqual((await decryptBackup(encrypted,pw)).tour,tour);

await page.unrouteAll({behavior:'wait'});await staff.unrouteAll({behavior:'wait'});
await browser.close();browser=undefined;
await mf.dispose();mf=new Miniflare(config);
const fresh=await login('owner');
assert.deepEqual((await(await api(path,200,{cookie:fresh})).json()).tour,tour);
for(const [id,original] of images){
 const persistedImage=await api('/api/staff/tours/'+apartment.id+'/images/'+id+'?version=1',200,{cookie:fresh});
 assert.deepEqual(Buffer.from(await persistedImage.arrayBuffer()),Buffer.from(cleanJpeg(new Uint8Array(await original.arrayBuffer()))));
}
console.log('PASS six images, six original byte comparisons, two drafts, ten doorway directions, lost-response replay, room retry, staff restriction, private publication and revocation. Output:',run);
}finally{await browser?.close();await mf.dispose();}
