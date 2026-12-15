import {appCode} from '../tests/synthetic-totp.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {openInstallation,backUp,restore} from './maintenance.mjs';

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
const send=async(mf,host,url,{method='GET',body,contentType='application/json',cookie='',source=host}={})=>
  mf.dispatchFetch(host+url,{method,redirect:'manual',headers:{Origin:source,'Content-Type':contentType,Cookie:cookie},
    ...(body===undefined?{}:{body:contentType==='application/json'?JSON.stringify(body):body})});
const expect=async(mf,host,url,status,options)=>{
  const reply=await send(mf,host,url,options);
  assert.equal(reply.status,status,url+' returned '+reply.status);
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
  await expect(expired,origin,'/api/staff/sign-in',202,{method:'POST',body:{username:'recovery-owner',password}});
  const raced=await Promise.all(['owner','other'].map(username=>send(first,origin,'/api/official/enroll',{method:'POST',body:{code,username,password}})));
  assert.deepEqual(raced.map(item=>item.status).sort(),[200,409]);
  const admin=(await site.query('SELECT username FROM staff_accounts'))[0].username;
  assert.ok(!JSON.stringify(await site.query('SELECT * FROM staff_accounts')).includes(password));
  assert.ok(!JSON.stringify(await site.query('SELECT * FROM official_installation')).includes(code));
  assert.equal((await site.query('SELECT count(*) n FROM staff_accounts'))[0].n,1);
  await expect(first,restoredOrigin,'/staff',403);
  await expect(second,restoredOrigin,'/api/official/enroll',403,{method:'POST',body:{code,username:'outsider',password}});
  const reserve=[];
  const login=async(mf,host)=>{
    const start=await expect(mf,host,'/api/staff/sign-in',202,{method:'POST',body:{username:admin,password}});
    assert.ok(!start.headers.get('set-cookie'));
    const {ticket,setup}=await start.json();
    const reply=await expect(mf,host,'/api/staff/sign-in',200,{method:'POST',body:{ticket,code:setup?appCode(setup):reserve.pop()}});
    if(mf===first&&setup)reserve.push(...(await reply.clone().json()).issued);
    return reply.headers.get('Set-Cookie').split(';')[0];
  };
  const cookie=await login(first,origin);
  const tour=JSON.parse(await readFile(join(root,'cloudflare','sample.json'),'utf8'));
  const photos={};
  for (const room of tour.rooms) {
    const image=await readFile(join(root,'cloudflare','sample-images',room.id+'.jpg'));
    const reply=await expect(first,origin,'/api/staff/photos',201,{method:'POST',cookie,contentType:'image/jpeg',body:image});
    photos[room.id]=(await reply.json()).id;
  }
  const apartment=await (await expect(first,origin,'/api/staff/apartments',201,{method:'POST',cookie,body:{tour,photos}})).json();
  const editorSetup=await expect(first,origin,'/api/staff/accounts',201,{method:'POST',cookie,body:{username:'synthetic-editor',role:'editor'}});
  const editorLogin={username:'synthetic-editor',password:(await editorSetup.json()).temporaryPassword};
  const prompt=await expect(first,origin,'/api/staff/sign-in',202,{method:'POST',body:editorLogin});
  assert.equal(prompt.headers.get('Set-Cookie'),null);
  const editor=await expect(first,origin,'/api/staff/sign-in',200,{method:'POST',body:{...editorLogin,newPassword:'Synthetic editor test password',confirmation:'Synthetic editor test password'}});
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
  const pendingAdmin=await expect(first,origin,'/api/staff/accounts',201,{method:'POST',cookie,body:{username:'former-owner',role:'administrator'}});
  const pendingSecret=(await pendingAdmin.json()).temporaryPassword;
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
  const getImage=site.readImage;
  await site.query('CREATE TABLE lt360_bootstrap_synthetic(owner TEXT)');
  await assert.rejects(backUp(site,options),/write barrier/);
  assert.equal((await site.query('SELECT count(*) n FROM official_restore'))[0].n,0);
  await site.query('DROP TABLE lt360_bootstrap_synthetic');
  const missing=Object.values(photos)[0];
  await assert.rejects(backUp({...site,readImage:key=>key===missing?Promise.reject(Object.assign(Error('unavailable'),{retryable:false})):getImage(key)},{...options,path:join(path,'incomplete.lt360backup')}),/required apartment photo/);
  let checkedPause=false;
  const receipt=await backUp({...site,readImage:async key=>{
    if(!checkedPause){
      checkedPause=true;
      await expect(first,origin,'/api/staff/apartments',503,{method:'POST',cookie,body:{tour,photos}});
      await assert.rejects(site.query("UPDATE staff_accounts SET revision=revision+1"),/LT360_BACKUP/);
    }
    return getImage(key);
  }},options);
  assert.ok(receipt.restoreVerified && checkedPause);
  assert.equal(receipt.images,Object.keys(photos).length);
  const recovery={reviewer:admin,path:backup,privateKey:pair.privateKey.export({format:'jwk'}),expectedDigest:receipt.sha256};
  // Restore on the matching schema. A failed write leaves the new URL closed;
  // the same backup can resume without deleting successfully transferred data.
  await assert.rejects(restore(target,recovery),/same reviewed database schema/);
  await target.query('CREATE INDEX IF NOT EXISTS synthetic_updated_index ON photos(ready)');
  await assert.rejects(restore(target,{...recovery,expectedDigest:'f'.repeat(64)}),/SHA-256/);
  for(const reviewer of [undefined,'synthetic-editor','missing','former-owner'])await assert.rejects(restore(target,{...recovery,reviewer}),/LT360_RESTORE_ADMIN/);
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
  const accounts=site=>site.query('SELECT * FROM staff_accounts ORDER BY username');
  const expectedAccounts=(await accounts(site)).map(a=>a.username===admin?a:{...a,disabled:1,revision:a.revision+1,password_verifier:a.username==='former-owner'?'reset-required':a.password_verifier});
  assert.ok(JSON.stringify(await accounts(target))===JSON.stringify(expectedAccounts),'Only the named reviewer should remain enabled, with verifiers intact.');
  for(const table of ['permissions','uac_policy'])
    assert.deepEqual(await target.query('SELECT * FROM '+table+' ORDER BY rowid'),await site.query('SELECT * FROM '+table+' ORDER BY rowid'));
  assert.deepEqual(await target.query('SELECT * FROM access_history'),savedAudit);
  for(const id of Object.values(photos))assert.deepEqual(await target.readImage(id),id===legacyKey?cleanSource:await site.readImage(id));
  assert.deepEqual(await site.readImage(legacyKey),legacyBytes);
  assert.equal((await target.query("SELECT count(*) n FROM staff_factors"))[0].n,0);
  assert.equal((await target.query("SELECT count(*) n FROM factor_tickets"))[0].n,0);
  assert.ok((await target.query("SELECT * FROM factor_rules WHERE name=?",[admin])).length);
  await expect(second,restoredOrigin,'/api/staff/sign-in',403,{method:'POST',body:{username:admin,password}});
  // Operator authority is separate from possession of the archived password.
  const temporary=randomBytes(24).toString('hex');
  const recoverySql=execFileSync(process.execPath,[join(root,'cloudflare/bootstrap-password-admin.mjs'),admin,'--recover'],
    {encoding:'utf8',input:temporary,windowsHide:true});
  assert.ok(!recoverySql.includes(temporary));
  await target.db.exec(recoverySql.replace(/\s+/g,' '));
  const restoredStart=await expect(second,restoredOrigin,'/api/staff/sign-in',202,{method:'POST',body:{username:admin,password:temporary}});
  assert.ok((await restoredStart.json()).changeRequired);
  const changed=randomBytes(24).toString('hex');
  const restoredPrompt=await expect(second,restoredOrigin,'/api/staff/sign-in',202,{method:'POST',body:{
    username:admin,password:temporary,newPassword:changed,confirmation:changed
  }});
  const {ticket,setup}=await restoredPrompt.json();
  assert.ok(setup);
  await expect(second,restoredOrigin,'/api/staff/sign-in',400,{method:'POST',body:{ticket,code:reserve[0]}});
  const restoredLogin=await expect(second,restoredOrigin,'/api/staff/sign-in',200,{method:'POST',body:{ticket,code:appCode(setup)}});
  const newCookie=restoredLogin.headers.get('Set-Cookie').split(';')[0];
  await expect(second,restoredOrigin,'/api/staff/sign-in',401,{method:'POST',body:{username:admin,password:temporary}});
  await expect(second,restoredOrigin,'/api/staff/drafts/'+apartment.id,200,{cookie:newCookie});
  await expect(second,restoredOrigin,'/api/staff/drafts/'+apartment.id,401,{cookie});
  await expect(second,restoredOrigin,'/api/official/enroll',409,{method:'POST',body:{code:otherCode,username:'cannot-reset',password}});
  assert.ok((await target.query('SELECT available FROM versions')).every(r=>r.available===Number.MAX_SAFE_INTEGER));
  await expect(second,restoredOrigin,'/api/guest/unlock',401,{method:'POST',body:invitation});
  assert.equal((await target.query('SELECT count(*) n FROM staff_accounts'))[0].n,3);
  await expect(second,restoredOrigin,'/api/staff/sign-in',401,{method:'POST',body:{username:'former-owner',password:pendingSecret}});
  await expect(second,restoredOrigin,'/api/staff/sign-in',401,{method:'POST',body:{username:'synthetic-editor',password:'Synthetic editor test password'}});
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
  const open=()=>openInstallation({account,worker:'synthetic-agency',token:'fixture-only',fetcher:async(url,request)=>{
    assert.match(url,new RegExp('^https://api.cloudflare.com/client/v4/accounts/'+account+'/'));
    assert.equal(request.headers.Authorization,'Bearer fixture-only');
    const respond=result=>Response.json({success:true,result});
    if(url.endsWith('/subdomain'))return respond({subdomain:'test-account'});
    if(url.endsWith('/deployments'))return respond({deployments});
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
      await page.waitForLoadState('networkidle');
      await page.locator('#sign-in [name=username]').fill('browser-owner');
      await page.locator('#sign-in [name=passphrase]').fill(password);
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
      await page.locator('#factor-code').waitFor();
      const manual=await page.locator('#factor-key').textContent();
      assert.equal(manual.length,32);
      await page.locator('#factor-code').fill(appCode(manual));
      await page.getByText('Verify code',{exact:true}).click();
      await page.locator('#factor-values').waitFor();
      await page.emulateMedia({media:'print'});
      assert.ok(await page.locator('#factor-values').isVisible());
      assert.ok(!await page.locator('#sign-in').isVisible());
      await page.emulateMedia({media:'screen'});
      await page.locator('#factor-actions').getByText('Done').click();
      await page.getByText('Create second administrator',{exact:true}).click();
      await page.locator('#second-notice').waitFor();
      assert.equal(await page.locator('#create [name=role]').inputValue(),'administrator');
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
