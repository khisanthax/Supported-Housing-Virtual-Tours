import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {bootstrap,checkpoint,verifySeed,verifyStores} from '../official/bootstrap.mjs';

const secret = [{name:'TEMPORARY_ADMIN_PASSWORD',type:'secret_text'}];
const stamp = '2026-12-02T12:00:00Z';
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function provider(){
  const versions=[1,2,3].map(number=>({number,id:id(number),metadata:{source:'dash',created_on:stamp},
    resources:{bindings:number===3?secret:[],script:{last_deployed_from:'dash_template',etag:'8fd501a14044ad156bde7244072b12d71f0573ee403fef0679503d31dd27ba1c'}}}));
  const history={deployments:versions.map(v=>({id:id(v.number+3),created_on:'2026-12-02T12:00:0'+v.number+'Z',versions:[{version_id:v.id,percentage:100}]}))};
  return {history,versions};
}
function sample(seed=null){
  const db=new DatabaseSync(':memory:');
  const calls=[];
  return {db,calls,seed,identity:checkpoint(['identity']),table:checkpoint(['account','origin','db','kv']),readSeed:async()=>seed,
    query:async sql=>db.prepare(sql).all(), keys:async()=>[],migrate:async()=>{calls.push('migrate');db.exec('CREATE TABLE IF NOT EXISTS staff_accounts(name TEXT)');},
    deploy:async()=>calls.push('deploy'),verifyLive:async()=>calls.push('verify')};
}
test('provider dashboard history authorizes the observed starter only',()=>{
  const {history,versions}=provider();
  assert.equal(verifySeed(history,versions,{bindings:secret}).version,id(3));
  for(const mutate of [
    v=>v[1].resources.script.etag='other',v=>v[0].metadata.source='wrangler',
    v=>v[1].resources.bindings=secret,v=>v[0].number=4,v=>v[2].resources.bindings=[]]){
    const copy=structuredClone(versions);mutate(copy);assert.throws(()=>verifySeed(history,copy,{bindings:secret}));
  }
  assert.throws(()=>verifySeed(history,versions.slice(1),{bindings:secret}));
});
test('empty and proven dashboard installations migrate then verify exactly once',async()=>{
  const p=provider();
  for(const seed of [null,verifySeed(p.history,p.versions,{bindings:secret})]){
    const f=sample(seed);await bootstrap(f);
    assert.deepEqual(f.calls,['migrate','deploy','verify']);
    await assert.rejects(bootstrap(f),/already contains data/);
    assert.deepEqual(f.calls,['migrate','deploy','verify']);
  }
});
test('foreign resources, names and previously created databases fail',()=>{
  const config={name:'one',d1_databases:[{database_name:'one-db',database_id:id(1)}],kv_namespaces:[{id:'kv1'}]};
  const db={uuid:id(1),name:'one-db',created_at:stamp},kv={id:'kv1',title:'one-photos'},seed={created:stamp};
  verifyStores(config,db,kv,seed);
  for(const [d,k] of [[{...db,uuid:id(2)},kv],[db,{...kv,title:'other'}],[db,{...kv,id:'other'}],[{...db,created_at:'2025-01-01'},kv]])
    assert.throws(()=>verifyStores(config,d,k,seed));
});
test('populated storage and a Worker change stop before mutation',async()=>{
  const f=sample();await assert.rejects(bootstrap({...f,keys:async()=>['jpeg']}));
  await assert.rejects(bootstrap({...f,readSeed:async()=>({version:id(2)})}));
  assert.deepEqual(f.calls,[]);
  f.db.exec("CREATE TABLE staff_accounts(name TEXT); INSERT INTO staff_accounts VALUES('owner')");
  await assert.rejects(bootstrap(f));assert.equal(f.db.prepare('SELECT name FROM staff_accounts').get().name,'owner');
});
test('concurrent build cannot migrate and deploy while claim is held',async()=>{
  const f=sample();
  await bootstrap({...f,migrate:async()=>{await assert.rejects(bootstrap(f),/active/);await f.migrate();}});
  assert.deepEqual(f.calls,['migrate','deploy','verify']);
});
test('a pre-existing view with no user tables stops initial provisioning',async()=>{
  const f=sample();
  f.db.exec('CREATE VIEW existing_agency_view AS SELECT 1 AS value');
  await assert.rejects(bootstrap(f),/saved objects/);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.db.prepare('SELECT value FROM existing_agency_view').get().value,1);
});
test('interrupted migrations and failed deploy resume only on original storage and version',async()=>{
  for(const action of ['migrate','deploy']){
    const f=sample();await assert.rejects(bootstrap({...f,[action]:async()=>{throw Error('interruption');}}));
    await assert.rejects(bootstrap({...f,table:checkpoint(['different'])}));
    await assert.rejects(bootstrap({...f,identity:checkpoint(['different origin or KV'])}),/different Worker version/);
    await bootstrap(f);assert.equal(f.calls.at(-1),'verify');
  }
});
test('application data appearing in an interrupted setup blocks the retry',async()=>{
  const f=sample();await assert.rejects(bootstrap({...f,deploy:async()=>{throw Error('interruption');}}));
  f.db.exec("INSERT INTO staff_accounts VALUES('owner')");await assert.rejects(bootstrap(f),/existing records/);
});
