import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {openInstallation,backUp,restore} from './maintenance.mjs';
import {cleanJpeg} from '../dist/photo-privacy.js';

const root=resolve(process.env.LT360_ACCEPTANCE_ROOT ?? resolve(import.meta.dirname,'..'));
const path=await mkdtemp(join(tmpdir(),'lt360-official-'));
const assets=join(root,'cloudflare','generated');
const cfg=JSON.parse(await readFile(join(root,'wrangler.jsonc'),'utf8'));
const vars=cfg.vars;
const origin='https://synthetic-agency.test-account.workers.dev';
const restoredOrigin='https://synthetic-recovery.test-account.workers.dev';
const setupCode=()=>randomBytes(32).toString('base64url')+'.'+(Date.now()+1500000);
const code=randomBytes(32).toString('base64url'),otherCode=setupCode();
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
  try{return new Response(await readFile(asset),{headers:{'Content-Type':asset.endsWith('.js')?'text/javascript':'text/html'}});}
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
const send=async(mf,host,url,{method='GET',body,contentType='application/json',cookie='',source=host,headers={}}={})=>
  mf.dispatchFetch(host+url,{method,redirect:'manual',headers:{Origin:source,'Content-Type':contentType,Cookie:cookie,...headers},
    ...(body===undefined?{}:{body:contentType==='application/json'?JSON.stringify(body):body})});
const expect=async(mf,host,url,status,options)=>{
  const reply=await send(mf,host,url,options);
  assert.equal(reply.status,status,url+' '+(reply.status===status?'':await reply.clone().text()));
  return reply;
};
const toSite=async (mf,siteOrigin)=>{
  const db=await mf.getD1Database('DB');
  const photos=await mf.getKVNamespace('PHOTOS');
  return {
    origin:siteOrigin,db,photos,storageIdentity:siteOrigin===origin?'a'.repeat(64):'b'.repeat(64),
    query:async(sql,params=[])=>(await db.prepare(sql).bind(...params).all()).results,
    async *listImages(){yield* (await photos.list()).keys;},
    readImage:async(key)=>{
      const value=await photos.get(key,'arrayBuffer');
      if(value===null)throw Object.assign(Error('Missing image'),{status:404});
      return Buffer.from(value);
    },
    writeImage:(key,bytes)=>photos.put(key,bytes)
  };
};
const resources=[];
try {
  // A raw checkout must stop before any remote command if binding substitution
  // did not happen. Verify the official link targets the approved template URL.
  assert.throws(()=>execFileSync(process.execPath,['official/deploy.mjs'],{cwd:root,stdio:'pipe',windowsHide:true}),error=>
    error.status===1 && error.stderr.toString().includes('stopped before contacting Cloudflare'));
  const template='https://github.com/synthetic-owner/synthetic-template';
  const {verifiedButton}=await import('./deploy-link.mjs');
  const tree='a'.repeat(40);
  const publicHead=async url=>{
    assert.equal(url,'https://api.github.com/repos/synthetic-owner/synthetic-template/commits/HEAD');
    return Response.json({commit:{tree:{sha:tree}}});
  };
  const button=await verifiedButton(template,tree,publicHead);
  await assert.rejects(verifiedButton(template+'/tree/codex%2Fofficial-deploy',tree,publicHead),/repository root/);
  await assert.rejects(verifiedButton(template,'b'.repeat(40),publicHead),/differ/);
  await assert.rejects(verifiedButton(template,tree,async()=>new Response(null,{status:404})),/404/);
  assert.equal(new URL(button.trim().match(/\]\((https:\/\/deploy\.workers\.cloudflare\.com\/\?.*)\)$/)[1]).searchParams.get('url'),template);
  // These are the same migration files the official production command uses.
  const local=['d1','migrations','apply','DB','--local','--persist-to',join(path,'d1'), '--config','wrangler.jsonc'];
  assert.match(wrangler(...local),/0006_backup_barrier/);
  assert.match(wrangler(...local),/No migrations to apply/i);
  await mkdir(bundle);
  wrangler('deploy','--dry-run','--config','wrangler.jsonc','--outdir',bundle);
  const source=await readFile(join(bundle,'worker.js'),'utf8');
  const first=runtime(source,{...vars,TEMPORARY_ADMIN_PASSWORD:code});resources.push(first);
  const second=runtime(source,{...vars,LT360_SETUP_CODE:otherCode});resources.push(second);
  const staleRecovery=randomBytes(32).toString('base64url')+'.'+(Date.now()-60000);
  const disabled=runtime(source,{...vars,LT360_SETUP_CODE:staleRecovery});resources.push(disabled);
  const expired=runtime(source,{...vars,TEMPORARY_ADMIN_PASSWORD:code,LT360_SETUP_CODE:otherCode});resources.push(expired);
  const site=await toSite(first,origin), target=await toSite(second,restoredOrigin);
  await prepare(site.db);await prepare(target.db);
  await prepare(await disabled.getD1Database('DB'));await prepare(await expired.getD1Database('DB'));
  assert.equal((await expect(first,origin,'/',303)).headers.get('Location'),'/setup');
  assert.match(await (await expect(first,origin,'/setup',200)).text(),/temporary password you saved in Cloudflare/);
  await expect(first,origin,'/official/setup.js',200);
  await expect(first,origin,'/api/staff/accounts',503);
  await expect(first,origin,'/api/official/enroll',403,{method:'POST',body:{code:otherCode,username:'outsider',password}});
  await expect(disabled,origin,'/api/official/enroll',403,{method:'POST',body:{code,username:'outsider',password}});
  await expect(disabled,origin,'/api/official/enroll',403,{method:'POST',body:{code:staleRecovery,username:'outsider',password}});
  await expect(first,origin,'/api/official/enroll',400,{method:'POST',source:'https://outside.example',body:{code,username:'outsider',password}});
  assert.equal((await site.query('SELECT count(*) n FROM staff_accounts'))[0].n,0);
  assert.equal((await site.query('SELECT count(*) n FROM official_installation'))[0].n,0);
  const expiredDb=await expired.getD1Database('DB');
  const initialExpiry=(await expiredDb.prepare('SELECT expires FROM official_setup_window').first()).expires;
  assert.ok(initialExpiry>Date.now()+59*60000 && initialExpiry<=Date.now()+60*60000);
  await expiredDb.exec('UPDATE official_setup_window SET expires=0');
  await prepare(expiredDb);
  await expect(expired,origin,'/api/official/enroll',403,{method:'POST',body:{code,username:'outsider',password}});
  const recoveryInput={method:'POST',body:{code:otherCode,username:'recovery-owner',password}};
  // Model an owner who missed the success reply, reopened the address, and retried.
  await expect(expired,origin,'/api/official/enroll',200,recoveryInput);
  assert.equal((await expect(expired,origin,'/',303)).headers.get('Location'),'/staff');
  await expect(expired,origin,'/api/official/enroll',409,recoveryInput);
  assert.equal((await expiredDb.prepare('SELECT count(*) n FROM staff_accounts').first()).n,1);
  await expect(expired,origin,'/api/staff/sign-in',200,{method:'POST',body:{username:'recovery-owner',password}});
  const raced=await Promise.all(['owner','other'].map(username=>send(first,origin,'/api/official/enroll',{method:'POST',body:{code,username,password}})));
  assert.deepEqual(raced.map(item=>item.status).sort(),[200,409]);
  const admin=(await site.query('SELECT username FROM staff_accounts'))[0].username;
  assert.ok(!JSON.stringify(await site.query('SELECT * FROM staff_accounts')).includes(password));
  assert.ok(!JSON.stringify(await site.query('SELECT * FROM official_installation')).includes(code));
  assert.equal((await site.query('SELECT count(*) n FROM staff_accounts'))[0].n,1);
  await expect(first,restoredOrigin,'/staff',403);
  await expect(second,restoredOrigin,'/api/official/enroll',403,{method:'POST',body:{code,username:'outsider',password}});
  const login=async(mf,host)=>{
    const reply=await expect(mf,host,'/api/staff/sign-in',200,{method:'POST',body:{username:admin,password}});
    return reply.headers.get('Set-Cookie').split(';')[0];
  };
  const cookie=await login(first,origin);
  const tour=JSON.parse(await readFile(join(root,'cloudflare','sample.json'),'utf8'));
  const retryImage=await readFile(join(root,'cloudflare','sample-images',tour.rooms[0].id+'.jpg'));
  const uploadRetry={method:'POST',cookie,contentType:'image/jpeg',body:retryImage,
    headers:{'Idempotency-Key':randomBytes(16).toString('hex')}};
  const originalUpload=await (await expect(first,origin,'/api/staff/photos',201,uploadRetry)).json();
  await site.query('UPDATE photos SET ready=-1 WHERE id=?',[originalUpload.id]); // Cleanup reserved it before interruption.
  await expect(first,origin,'/api/staff/photos',503,uploadRetry);
  assert.equal((await site.query('SELECT ready FROM photos WHERE id=?',[originalUpload.id]))[0].ready,-1);
  await expect(first,origin,'/api/staff/cleanup',200,{method:'POST',cookie,body:{}});
  assert.equal((await site.query('SELECT id FROM photos WHERE id=?',[originalUpload.id])).length,0);
  await assert.rejects(site.readImage(originalUpload.id),/Missing image/);
  await expect(first,origin,'/api/staff/photos',410,uploadRetry);
  const retiredRefs=Object.fromEntries(tour.rooms.map(room=>[room.id,originalUpload.id]));
  await expect(first,origin,'/api/staff/apartments',410,{method:'POST',cookie,body:{tour,photos:retiredRefs}});
  const retriedUpload=await (await expect(first,origin,'/api/staff/photos',201,{
    ...uploadRetry,headers:{'Idempotency-Key':randomBytes(16).toString('hex')}
  })).json();
  assert.notEqual(retriedUpload.id,originalUpload.id);
  assert.equal((await site.query('SELECT ready FROM photos WHERE id=?',[retriedUpload.id]))[0].ready,1);
  assert.deepEqual(await site.readImage(retriedUpload.id),Buffer.from(cleanJpeg(retryImage)));
  await site.query('UPDATE photo_age SET created=0 WHERE id=?',[retriedUpload.id]);
  await expect(first,origin,'/api/staff/cleanup',200,{method:'POST',cookie,body:{}});
  const photos={};
  for (const room of tour.rooms) {
    const image=await readFile(join(root,'cloudflare','sample-images',room.id+'.jpg'));
    const reply=await expect(first,origin,'/api/staff/photos',201,{method:'POST',cookie,contentType:'image/jpeg',body:image});
    photos[room.id]=(await reply.json()).id;
  }
  const apartment=await (await expect(first,origin,'/api/staff/apartments',201,{method:'POST',cookie,body:{tour,photos}})).json();
  await expect(first,origin,'/api/staff/accounts',201,{method:'POST',cookie,body:{username:'synthetic-editor',role:'editor',password:'Synthetic editor test password'}});
  const editor=await expect(first,origin,'/api/staff/sign-in',200,{method:'POST',body:{username:'synthetic-editor',password:'Synthetic editor test password'}});
  await expect(first,origin,'/api/staff/accounts',403,{cookie:editor.headers.get('Set-Cookie').split(';')[0]});
  const restricted=editor.headers.get('set-cookie').split(';')[0];
  await expect(first,origin,'/api/staff/drafts/'+apartment.id,403,{cookie:restricted});
  await expect(first,origin,'/api/staff/offline',403,{cookie:restricted});
  await expect(first,origin,'/api/staff/apartments/'+apartment.id,400,{method:'PATCH',cookie,body:{action:'publish',expectedVersion:apartment.version}});
  await expect(first,origin,'/api/staff/apartments/'+apartment.id,200,{method:'PATCH',cookie,body:{action:'publish',privacyReviewed:true,expectedVersion:apartment.version}});
  // The fixture KV is immediately coherent. Skip only the production wait.
  await site.query('UPDATE versions SET available=0 WHERE apartment=?',[apartment.id]);
  const share=await (await expect(first,origin,'/api/staff/shares',201,{method:'POST',cookie,body:{
    apartments:[apartment.id],expires:Date.now()+300000,wordCount:3
  }})).json();
  const invitation={token:new URL(share.url).hash.slice(1),code:share.code};
  const unlocked=await expect(first,origin,'/api/guest/unlock',200,{method:'POST',body:invitation});
  const guestCookie=unlocked.headers.get('set-cookie').split(';')[0];
  const unrelatedOrigin='https://independent-agency.test-account.workers.dev';
  const unrelated=runtime(source,{...vars,LT360_INSTALL_KEY:otherCode});resources.push(unrelated);
  await prepare(await unrelated.getD1Database('DB'));
  await expect(unrelated,unrelatedOrigin,'/api/official/enroll',200,{method:'POST',body:{code:otherCode,username:'independent-owner',password}});
  await expect(unrelated,unrelatedOrigin,'/api/staff/drafts/'+apartment.id,401,{cookie});
  await expect(unrelated,unrelatedOrigin,'/api/guest/unlock',401,{method:'POST',body:invitation});
  await expect(unrelated,unrelatedOrigin,'/api/guest/catalog',401,{cookie:guestCookie});
  await expect(unrelated,unrelatedOrigin,'/api/guest/tours/'+apartment.id+'/images/'+tour.rooms[0].id,401,{cookie:guestCookie});
  const disposable=await (await expect(first,origin,'/api/staff/shares',201,{method:'POST',cookie,
    body:{apartments:[apartment.id],expires:Date.now()+300000,wordCount:3}})).json();
  const replayPath='/api/staff/shares/'+disposable.id;
  const viewer=await expect(first,origin,'/api/guest/unlock',200,{method:'POST',
    body:{token:new URL(disposable.url).hash.slice(1),code:disposable.code}});
  const viewerCookie=viewer.headers.get('set-cookie').split(';')[0];
  await expect(first,origin,replayPath,401,{method:'DELETE',cookie:viewerCookie});
  await expect(first,origin,replayPath,200,{method:'DELETE',cookie});
  const revokedRow=()=>site.query('SELECT revision,revoked FROM shares WHERE id=?',[disposable.id]);
  const once=await revokedRow();assert.ok(once[0].revoked);
  await expect(first,origin,replayPath,200,{method:'DELETE',cookie});
  assert.deepEqual(await revokedRow(),once);
  await expect(first,origin,'/api/guest/catalog',401,{cookie:viewerCookie});
  await site.query("INSERT INTO uac_policy(key,value,changed_by,changed_at) VALUES('sharing.enabled',1,?,?)",[admin,Date.now()]);
  // Seed private location bytes as an older installation could have stored them.
  const legacyKey=Object.values(photos)[0], cleanSource=await site.readImage(legacyKey);
  const marker=Buffer.from('synthetic-camera-tag');
  const legacyBytes=Buffer.concat([cleanSource.subarray(0,2),Buffer.from([255,254,0,marker.length+2]),marker,cleanSource.subarray(2)]);
  await site.writeImage(legacyKey,legacyBytes);
  await site.query('UPDATE photos SET bytes=? WHERE id=?',[legacyBytes.length,legacyKey]);
  const savedAudit=await site.query('SELECT * FROM access_history');
  await prepare(site.db); // Same release reapplied to existing records.
  assert.equal((await expect(first,origin,'/setup',303)).headers.get('Location'),'/staff');
  await expect(first,origin,'/api/official/enroll',409,{method:'POST',body:{code,username:'cannot-reset',password}});
  // Reload an additive revision into the same D1 and KV bindings.
  await site.query('CREATE INDEX IF NOT EXISTS synthetic_updated_index ON photos(ready)');
  const pair=generateKeyPairSync('rsa',{modulusLength:3072});
  const backup=join(path,'installation.lt360backup');
  const options={path:backup,publicKey:pair.publicKey.export({format:'jwk'})};
  await assert.rejects(backUp(target,options),/initialized installation/);
  await site.query("INSERT INTO official_restore(id,source_digest) VALUES(1,'backup:another-synthetic-job')");
  await assert.rejects(backUp(site,options),/already in maintenance/);
  assert.equal((await site.query('SELECT source_digest FROM official_restore'))[0].source_digest,'backup:another-synthetic-job');
  await site.query("DELETE FROM official_restore WHERE source_digest='backup:another-synthetic-job'");
  await assert.rejects(backUp({...site,query:async(sql,params)=>{
    const result=await site.query(sql,params);
    if(sql.startsWith('INSERT INTO official_restore('))throw Object.assign(Error('Lost backup claim response'),{status:503});
    return result;
  }},{...options,path:join(path,'lost-backup-claim.lt360backup')}),/Lost backup claim response/);
  assert.equal((await site.query('SELECT count(*) n FROM official_restore'))[0].n,0);
  await expect(first,origin,'/api/staff/drafts/'+apartment.id,200,{cookie});
  const getImage=site.readImage;
  await site.query('CREATE TABLE lt360_bootstrap_synthetic(owner TEXT)');
  await assert.rejects(backUp(site,options),/write barrier/);
  assert.equal((await site.query('SELECT count(*) n FROM official_restore'))[0].n,0);
  await site.query('DROP TABLE lt360_bootstrap_synthetic');
  const missing=Object.values(photos)[0];
  await assert.rejects(backUp({...site,readImage:key=>key===missing?Promise.reject(Object.assign(Error('unavailable'),{retryable:false})):getImage(key)},{...options,path:join(path,'incomplete.lt360backup')}),/required apartment photo/);
  let checkedPause=false;
  const receipt=await backUp({...site,query:async(sql,params)=>{
    const result=await site.query(sql,params);
    if(sql.startsWith('DELETE FROM official_restore '))throw new DOMException('Lost backup unlock response','TimeoutError');
    return result;
  },readImage:async key=>{
    if(!checkedPause){
      checkedPause=true;
      await expect(first,origin,'/api/staff/apartments',503,{method:'POST',cookie,body:{tour,photos}});
      await assert.rejects(site.query("UPDATE staff_accounts SET revision=revision+1"),/LT360_BACKUP/);
    }
    return getImage(key);
  }},options);
  assert.ok(receipt.restoreVerified && checkedPause);
  assert.equal(receipt.images,Object.keys(photos).length);
  assert.equal((await site.query('SELECT count(*) n FROM official_restore'))[0].n,0);
  const recovery={path:backup,privateKey:pair.privateKey.export({format:'jwk'}),expectedDigest:receipt.sha256};
  // Restore on the matching schema. A failed write leaves the new URL closed;
  // the same backup can resume without deleting successfully transferred data.
  await assert.rejects(restore(target,recovery),/same reviewed database schema/);
  await target.query('CREATE INDEX IF NOT EXISTS synthetic_updated_index ON photos(ready)');
  await assert.rejects(restore(target,{...recovery,expectedDigest:'f'.repeat(64)}),/SHA-256/);
  const wrongKey=generateKeyPairSync('rsa',{modulusLength:3072}).privateKey.export({format:'jwk'});
  await assert.rejects(restore(target,{...recovery,privateKey:wrongKey}));
  assert.equal((await target.query('SELECT count(*) n FROM official_restore'))[0].n,0);
  await assert.rejects(restore(site,recovery),/fresh destination/);
  let failed=false;
  await assert.rejects(restore({...target,writeImage:async(key,bytes)=>{
    if(failed)throw Error('Synthetic interrupted transfer');
    failed=true;await target.writeImage(key,bytes);throw Error('Synthetic interrupted transfer');
  }},recovery),/interrupted transfer/);
  await expect(second,restoredOrigin,'/setup',503);
  await assert.rejects(restore({...target,storageIdentity:'c'.repeat(64),writeImage:()=>assert.fail('wrong KV write')},recovery),
    /storage cannot be verified/);
  const justWritten=new Set(),delayed=new Set();
  await restore({...target,writeImage:async(key,bytes)=>{await target.writeImage(key,bytes);justWritten.add(key);},
    readImage:async key=>{
      if(justWritten.delete(key)){delayed.add(key);throw Object.assign(Error('KV still propagating'),{status:404,retryable:true});}
      return target.readImage(key);
    }},recovery);
  assert.ok(delayed.size>0);
  await restore(target,recovery);
  await assert.rejects(restore({...target,readImage:async()=>Buffer.from('wrong namespace')},recovery),/does not match the archive image storage/);
  for(const table of ['permissions','staff_accounts','uac_policy'])
    assert.deepEqual(await target.query('SELECT * FROM '+table+' ORDER BY rowid'),await site.query('SELECT * FROM '+table+' ORDER BY rowid'));
  assert.deepEqual(await target.query('SELECT * FROM access_history'),savedAudit);
  for(const id of Object.values(photos))assert.deepEqual(await target.readImage(id),id===legacyKey?cleanSource:await site.readImage(id));
  assert.deepEqual(await site.readImage(legacyKey),legacyBytes);
  const newCookie=await login(second,restoredOrigin);
  await expect(second,restoredOrigin,'/api/staff/drafts/'+apartment.id,200,{cookie:newCookie});
  await expect(second,restoredOrigin,'/api/staff/drafts/'+apartment.id,401,{cookie});
  await expect(second,restoredOrigin,'/api/official/enroll',409,{method:'POST',body:{code:otherCode,username:'cannot-reset',password}});
  assert.ok((await target.query('SELECT available FROM versions')).every(r=>r.available===Number.MAX_SAFE_INTEGER));
  await expect(second,restoredOrigin,'/api/guest/unlock',401,{method:'POST',body:invitation});
  assert.equal((await target.query('SELECT count(*) n FROM staff_accounts'))[0].n,2);
  // Model a rollback to an older upload, with distinct D1 and KV on the newer version.
  const account='1'.repeat(32);
  const older='00000000-0000-0000-0000-000000000012';
  const newer='00000000-0000-0000-0000-000000000013';
  const liveDb='00000000-0000-0000-0000-000000000020';
  const liveKv='2'.repeat(32);
  const deployed=(version,date,tail)=>({
    id:'00000000-0000-0000-0000-0000000000'+tail,created_on:date,versions:[{version_id:version,percentage:100}]
  });
  const upgrade=deployed(newer,'2026-11-01T00:00:00Z','31');
  const rollback=deployed(older,'2026-11-02T00:00:00Z','32');
  let deployments=[upgrade,rollback], databaseOverride, namespaceOverride, extraBindings=[], wrongVersion=false;
  let storageCalls=0;
  const open=(failure)=>openInstallation({account,worker:'synthetic-agency',token:'fixture-only',fetcher:async(url,request)=>{
    assert.match(url,new RegExp('^https://api.cloudflare.com/client/v4/accounts/'+account+'/'));
    assert.equal(request.headers.Authorization,'Bearer fixture-only');
    const respond=result=>Response.json({success:true,result});
    if(url.endsWith('/subdomain'))return respond({subdomain:'test-account'});
    if(url.endsWith('/deployments')){
      if(failure instanceof Error)throw failure;
      if(failure)return Response.json({success:false,errors:[{code:10000,message:'Synthetic provider failure'}],messages:[],result:null},{status:failure});
      return respond({deployments});
    }
    if(url.includes('/versions/')){
      const version=url.split('/').at(-1);
      assert.ok([older,newer].includes(version));
      return respond({id:wrongVersion?newer:version,resources:{bindings:[
        {name:'DB',type:'d1',id:databaseOverride??(version===older?liveDb:'00000000-0000-0000-0000-000000000021')},
        {name:'PHOTOS',type:'kv_namespace',namespace_id:namespaceOverride??(version===older?liveKv:'4'.repeat(32))},
        {name:'OFFICIAL_DEPLOY',type:'plain_text',text:'1'},{name:'STAFF_LOGIN',type:'durable_object_namespace',class_name:'StaffLogin'},
        ...extraBindings
      ]}});
    }
    storageCalls++;
    if(url.endsWith('/d1/database/'+liveDb+'/query')){
      const input=JSON.parse(request.body);
      return respond([{success:true,results:await site.query(input.sql,input.params)}]);
    }
    if(url.includes('/storage/kv/namespaces/'+liveKv+'/values/'))
      return new Response(await site.readImage(url.split('/').at(-1)));
    assert.fail('Maintenance selected unapproved storage or script settings.');
  }});
  const adapter=await open();
  await adapter.assertCurrent();
  assert.equal(adapter.origin,origin);
  assert.equal(adapter.target.version,older);
  assert.equal((await adapter.query('SELECT origin FROM official_installation'))[0].origin,origin);
  assert.deepEqual(await adapter.readImage(missing),await site.readImage(missing));
  const baselineCalls=storageCalls;
  for(const status of [401,403,404,409,429,500,503])
    await assert.rejects(open(status),error=>error.status===status&&[404,429,500,503].includes(status)===error.retryable);
  await assert.rejects(open(new DOMException('Provider timed out','TimeoutError')),{name:'TimeoutError'});
  deployments=[upgrade,{...rollback,versions:[{version_id:older,percentage:75},{version_id:newer,percentage:25}]}];
  await assert.rejects(open(),/Route all traffic to one reviewed Worker version/);
  deployments=[upgrade,{...rollback,created_on:upgrade.created_on}];
  await assert.rejects(open(),/ambiguous active Worker deployment/);
  deployments=[rollback];
  wrongVersion=true;
  await assert.rejects(open(),/inconsistent active Worker version/);
  wrongVersion=false;
  extraBindings=[{name:'DB',type:'d1',id:liveDb}];
  await assert.rejects(open(),/unambiguous D1, KV/);
  extraBindings=[];
  databaseOverride=dbName;
  await assert.rejects(open(),/unambiguous D1, KV/);
  databaseOverride=undefined;
  namespaceOverride='invalid';
  await assert.rejects(open(),/unambiguous D1, KV/);
  namespaceOverride='3'.repeat(32);
  await assert.rejects(adapter.assertCurrent(),/version|bindings changed/);
  assert.notEqual((await open()).targetReceipt,adapter.targetReceipt);
  namespaceOverride=undefined;
  deployments=[{...rollback,id:upgrade.id,versions:[{version_id:newer,percentage:100}]}];
  await assert.rejects(adapter.assertCurrent(),/bindings changed/);
  assert.equal(storageCalls,baselineCalls,'Unsafe inventory must fail before D1 or KV access.');
  // A genuinely different Worker deployment reuses the same storage. Miniflare
  // reloads Worker modules over its current namespace bindings.
  const upgraded=source.replace('version: "0.2.0"','version: "0.2.1"');
  assert.notEqual(upgraded,source);
  const swap=script=>first.setOptions(convertV4MiniflareOptions({workers:[{
    name:'official',modules:true,script,compatibilityDate:cfg.compatibility_date,
    compatibilityFlags:cfg.compatibility_flags,bindings:vars,d1Databases:{DB:dbName},
    kvNamespaces:{PHOTOS:kv},durableObjects:{STAFF_LOGIN:{className:'StaffLogin',useSQLite:true}},
    serviceBindings:{ASSETS:assetApi}
  }]}));
  await swap(upgraded);
  const upgradeCookie=await login(first,origin);
  const version=await (await expect(first,origin,'/api/staff/version',200,{cookie:upgradeCookie})).json();
  assert.equal(version.version,'0.2.1');
  await expect(first,origin,'/api/staff/drafts/'+apartment.id,200,{cookie:upgradeCookie});
  await swap(source);
  const rolledBackCookie=await login(first,origin);
  assert.equal((await (await expect(first,origin,'/api/staff/version',200,{cookie:rolledBackCookie})).json()).version,'0.2.0');
  await expect(first,origin,'/api/staff/drafts/'+apartment.id,200,{cookie:rolledBackCookie});
  if(process.argv.includes('--browser')){
    const {chromium}=await import('playwright');
    const runner=runtime(source,{...vars,TEMPORARY_ADMIN_PASSWORD:code});resources.push(runner);
    await prepare(await runner.getD1Database('DB'));
    const browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:390,height:844}});
    try{
      const failures=[];
      page.on('pageerror',error=>failures.push(error.message));
      await page.route('**/*',async route=>{
        const request=route.request();
        if(new URL(request.url()).origin!==origin)return route.abort();
        const response=await runner.dispatchFetch(request.url(),{
          method:request.method(),headers:await request.allHeaders(),redirect:'manual',
          ...(request.postDataBuffer()?{body:request.postDataBuffer()}:{})
        });
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      });
      const landing=await runner.dispatchFetch(origin+'/',{redirect:'manual'});
      assert.equal(landing.status,303);
      assert.equal(landing.headers.get('Location'),'/setup');
      await page.goto(new URL(landing.headers.get('Location'),origin).href);
      assert.equal(await page.locator('#configure').getAttribute('open'),null);

      await page.locator('input[name=code]').fill(code);
      await page.getByLabel('Username').fill('browser-owner');
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByLabel('Repeat password').fill(password);
      await page.getByRole('button',{name:'Create Administrator'}).click();
      await page.getByRole('heading',{name:'LevelTwo360 is ready'}).waitFor();
      assert.equal(await page.locator('input[name=password]').inputValue(),'');
      assert.equal(await page.locator('#generated').inputValue(),'');
      assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
      await page.getByRole('link',{name:'Sign in to LevelTwo360'}).click();
      await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();
      await page.getByLabel('Username').fill('browser-owner');
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
      await page.getByRole('heading',{name:'Apartment Gallery'}).waitFor();
      await page.getByText('Backups and storage',{exact:true}).click();
      page.once('dialog',dialog=>dialog.accept());
      await page.getByRole('button',{name:'Clean up unused storage'}).click();
      await page.getByText('Removed 0 old versions and 0 photos in this pass.',{exact:false}).waitFor();
      const uploadAttempts=new Set();
      await page.route('**/api/staff/photos',route=>{
        uploadAttempts.add(route.request().headers()['idempotency-key']);
        return route.fallback();
      });
      const browserSite=await toSite(runner,origin);
      await page.route('**/api/staff/apartments',async route=>{
        const intercepted=route.request();
        const {photos}=intercepted.postDataJSON();
        for(const key of new Set(Object.values(photos)))
          await browserSite.query('UPDATE photo_age SET created=0 WHERE id=?',[key]);
        await expect(runner,origin,'/api/staff/cleanup',200,{
          method:'POST',cookie:(await intercepted.allHeaders()).cookie,body:{}
        });
        return route.fallback();
      },{times:1});
      const saved=await page.evaluate(async ({tour,jpeg})=>{
        const {saveDraft}=await import('/staff/editor/tour-store.js');
        const photo=new Blob([Uint8Array.from(atob(jpeg),character=>character.charCodeAt(0))],{type:'image/jpeg'});
        const draft={tour,images:new Map(tour.rooms.map(room=>[room.id,photo]))};
        const first=await saveDraft(draft).then(()=>null,error=>error.status);
        return {first,revision:await saveDraft(draft)};
      },{tour,jpeg:retryImage.toString('base64')});
      assert.deepEqual(saved,{first:410,revision:1});
      assert.equal(uploadAttempts.size,2,'Retry must re-upload the cleared photo with a new key.');
      assert.ok(!uploadAttempts.has(undefined));
      const [savedDraft]=await browserSite.query('SELECT photos FROM versions');
      const savedKeys=new Set(Object.values(JSON.parse(savedDraft.photos)));
      assert.equal(savedKeys.size,1);
      assert.deepEqual(await browserSite.readImage([...savedKeys][0]),Buffer.from(cleanJpeg(retryImage)));
      const signOut=page.getByRole('button',{name:'Sign Out',exact:true});
      await signOut.waitFor();
      await page.route('**/offline/offline-store.js',route=>route.abort());
      await signOut.click();
      await page.getByRole('heading',{name:'Staff sign-in'}).waitFor({timeout:8000});
      assert.equal(await page.evaluate(async()=> (await fetch('/api/staff/dashboard')).status),401);
      assert.match(await page.locator('#message').textContent(),/saved tours could not be removed/i);
      await page.getByLabel('Username').waitFor();
      assert.deepEqual(failures,[]);
      console.log('Option A Chromium acceptance passed at a 390 px viewport.');
    }finally{
      try{await page.unrouteAll({behavior:'wait'});}
      finally{await browser.close();}
    }
  }
  console.log('Option A local acceptance passed: Wrangler migrations and retry, real Worker/D1/KV/SQLite Durable Objects, owner-only atomic enrollment, sign-in, private draft/photo upload, verified encrypted recovery, restore retry and isolation, revised Worker with retained data.');
} finally {
  await Promise.allSettled(resources.map(resource=>resource.dispose()));
  await rm(path,{recursive:true,force:true});
}
