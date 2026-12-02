import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {activeDeployment,bindingIdentity,guardedUpdate,checkInstallConfig} from '../official/update-guard.mjs';

test('new installations check the raw deployment inputs before any remote write',()=>{
  const file=fileURLToPath(new URL('../wrangler.jsonc',import.meta.url));
  const root=fileURLToPath(new URL('../',import.meta.url));
  const cfg=JSON.parse(readFileSync(file,'utf8'));
  checkInstallConfig(cfg,file,root);
  for(const mutate of [
    c=>c.services=[{binding:'support',service:'other'}], c=>c.vars.SUPPORT_ENABLED='0',
    c=>c.vars.TOUR_UAC='0', c=>c.vars.STAFF_AUTH_MODE='legacy',
    c=>c.assets.run_worker_first=false, c=>c.d1_databases[0].migrations_dir='elsewhere',
    c=>c.durable_objects.bindings[0].script_name='another-worker',
    c=>c.compatibility_flags.push('global_fetch_strictly_public')
  ]){
    const copy=structuredClone(cfg);mutate(copy);
    assert.throws(()=>checkInstallConfig(copy,file,root),/before contacting Cloudflare/);
  }
});

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fixture(){
  const config={name:'test-agency',vars:{OFFICIAL_DEPLOY:'1',STAFF_AUTH_MODE:'password',STAFF_ACCOUNTS:'1',TOUR_API_BACKEND:'durable-object',TOUR_UAC:'1',DIAGNOSTICS_ENABLED:'1',SCHEMA_REQUIRED:'4'},d1_databases:[{database_id:id(8)}],kv_namespaces:[{id:'a'.repeat(32)}]};
  const bindings=[{name:'DB',type:'d1',id:id(8)},{name:'PHOTOS',type:'kv_namespace',namespace_id:'a'.repeat(32)},{name:'STAFF_LOGIN',type:'durable_object_namespace',namespace_id:'actor',class_name:'StaffLogin'},...Object.entries(config.vars).map(([name,text])=>({name,text,type:'plain_text'})),{name:'LT360_INSTALL_KEY',type:'secret_text'},{name:'CF_VERSION_METADATA',type:'version_metadata'},{name:'ASSETS',type:'assets'}];
  const writes=[];let active={version:id(1),deployment:id(2)};
  return {config,bindings,writes,readActive:async()=>active,readLatest:async()=>bindings,readVersion:async()=>bindings,stage:async()=>{writes.push('stage');return id(3);},migrate:async()=>writes.push('migrate'),promote:async version=>{writes.push('promote');active={version,deployment:id(4)};}};
}
test('a single full-traffic version is required; ambiguous and split traffic stop',()=>{
  const r={id:id(2),created_on:'2026-11-30',versions:[{version_id:id(1),percentage:100}]};
  assert.deepEqual(activeDeployment({deployments:[r]}),{deployment:id(2),version:id(1)});
  for(const rows of [[],[r,r],[{...r,versions:[{version_id:id(1),percentage:90}]}]])assert.throws(()=>activeDeployment({deployments:rows}));
});
test('foreign D1, KV, Durable Objects, dormant Help Hub settings, and duplicate bindings fail closed',()=>{
  const f=fixture();
  for(const [name,change] of [['DB',{id:id(9)}],['PHOTOS',{namespace_id:'b'.repeat(32)}],['STAFF_LOGIN',{script_name:'other'}],['OFFICIAL_DEPLOY',{text:'0'}]])assert.throws(()=>bindingIdentity(f.bindings.map(b=>b.name===name?{...b,...change}:b),f.config));
  for(const b of [{name:'SUPPORT_ENABLED',type:'plain_text',text:'0'},{name:'SUPPORT_HUB_TOKEN',type:'secret_text'},f.bindings[0]])assert.throws(()=>bindingIdentity([...f.bindings,b],f.config));
});
test('dormant latest metadata and mismatched staged namespace never migrate or receive traffic',async()=>{
  const f=fixture();await assert.rejects(guardedUpdate({...f,readLatest:async()=>[...f.bindings,{name:'SUPPORT_HUB_TOKEN',type:'secret_text'}]}));assert.deepEqual(f.writes,[]);
  await assert.rejects(guardedUpdate({...f,readVersion:async version=>version===id(3)?f.bindings.map(b=>b.name==='STAFF_LOGIN'?{...b,namespace_id:'other'}:b):f.bindings}));assert.deepEqual(f.writes,['stage']);
});
test('a concurrent deployment or failed migration stops promotion',async()=>{
  const f=fixture();let reads=0;await assert.rejects(guardedUpdate({...f,readActive:async()=>++reads===1?f.readActive():{deployment:id(7),version:id(1)}}));assert.deepEqual(f.writes,['stage']);
  const g=fixture();await assert.rejects(guardedUpdate({...g,migrate:async()=>{throw Error('synthetic migration interruption');}}));assert.deepEqual(g.writes,['stage']);
});
test('lost promotion reply reconciles with the live version without replay',async()=>{
  const f=fixture();const result=await guardedUpdate({...f,promote:async v=>{await f.promote(v);throw Error('lost reply');}});
  assert.deepEqual(result,{rollback:id(1),candidate:id(3)});assert.deepEqual(f.writes,['stage','migrate','promote']);
});
