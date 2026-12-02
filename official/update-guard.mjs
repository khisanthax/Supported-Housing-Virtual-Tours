import {resolve,dirname} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const variables=['OFFICIAL_DEPLOY','STAFF_AUTH_MODE','STAFF_ACCOUNTS','TOUR_API_BACKEND','TOUR_UAC','DIAGNOSTICS_ENABLED','SCHEMA_REQUIRED'];
const optionalSecrets=['TEMPORARY_ADMIN_PASSWORD','LT360_INSTALL_KEY','LT360_SETUP_CODE'];

// Check the supplied file before Wrangler can stage a binding or apply migrations.
export function checkInstallConfig(raw, file, root) {
  const allowed = '$schema name account_id main compatibility_date compatibility_flags workers_dev preview_urls keep_vars observability assets d1_databases kv_namespaces durable_objects migrations version_metadata vars'.split(' ');
  function keys(object, names) {
    return object && Object.keys(object).every(key => names.includes(key));
  }
  function pathMatches(path, expected) {
    return typeof path==='string' && resolve(dirname(resolve(file)),path)===resolve(root,expected);
  }
  const vars = raw.vars ?? {};
  const [db] = raw.d1_databases ?? [], [kv] = raw.kv_namespaces ?? [];
  const required = {OFFICIAL_DEPLOY:'1',STAFF_AUTH_MODE:'password',STAFF_ACCOUNTS:'1',
    TOUR_API_BACKEND:'durable-object',TOUR_UAC:'1',SCHEMA_REQUIRED:'4'};
  if (!keys(raw,allowed) || !keys(vars,variables) || !['0','1'].includes(vars.DIAGNOSTICS_ENABLED) ||
      !isDeepStrictEqual(raw.compatibility_flags,['nodejs_compat']) ||
      !Object.entries(required).every(([key,value])=>vars[key]===value) ||
      !isDeepStrictEqual(raw.durable_objects,{bindings:[{name:'STAFF_LOGIN',class_name:'StaffLogin'}]}) ||
      !isDeepStrictEqual(raw.version_metadata,{binding:'CF_VERSION_METADATA'}) ||
      !keys(db,['binding','database_id','database_name','migrations_dir','preview_database_id']) ||
      !keys(kv,['binding','id','preview_id']) || !pathMatches(db.migrations_dir,'official/migrations') ||
      !pathMatches(raw.main,'cloudflare/worker.mjs') || !pathMatches(raw.assets?.directory,'cloudflare/generated') ||
      !isDeepStrictEqual({...raw.assets,directory:''},{directory:'',binding:'ASSETS',run_worker_first:true,html_handling:'none'}))
    throw Error('Deploy stopped before contacting Cloudflare. The site settings differ from the reviewed installer. Give the build number to your site owner.');
}

export function activeDeployment(history){
  const rows=history?.deployments;
  if(!Array.isArray(rows)||!rows.length||rows.some(r=>!Number.isFinite(Date.parse(r.created_on))))throw Error('Missing or invalid deployment history.');
  const [current,previous]=[...rows].sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on));
  if(!uuid.test(current.id)||Date.parse(current.created_on)===Date.parse(previous?.created_on)||current.versions?.length!==1||current.versions[0].percentage!==100||!uuid.test(current.versions[0].version_id))throw Error('A single, unambiguous active deployment is required.');
  return {deployment:current.id,version:current.versions[0].version_id};
}

export function bindingIdentity(bindings,config){
  const expected=new Map([['DB','d1'],['PHOTOS','kv_namespace'],['STAFF_LOGIN','durable_object_namespace'],['ASSETS','assets'],['CF_VERSION_METADATA','version_metadata'],...variables.map(n=>[n,'plain_text'])]);
  if(Object.keys(config.vars).some(n=>!variables.includes(n)))throw Error('Unreviewed Worker variable in deployment configuration.');
  if(!Array.isArray(bindings))throw Error('Missing binding inventory.');
  const result=new Map();
  for(const b of bindings){
    const type=expected.get(b.name)??(optionalSecrets.includes(b.name)?'secret_text':undefined);
    if(!type||b.type!==type||result.has(b.name))throw Error('Unexpected or duplicate binding: '+b.name);
    let identity=type;
    if(b.name==='DB'){identity=b.id;if(identity!==config.d1_databases[0].database_id)throw Error('Configured D1 differs from the active installation.');}
    if(b.name==='PHOTOS'){identity=b.namespace_id;if(identity!==config.kv_namespaces[0].id)throw Error('Configured KV differs from the active installation.');}
    if(b.name==='STAFF_LOGIN'){
      identity=b.namespace_id??b.namespace;
      if(!identity||b.class_name!=='StaffLogin'||(b.script_name&&b.script_name!==config.name)||b.environment)throw Error('Unexpected login Durable Object ownership.');
    }
    if(type==='plain_text'){identity=b.text;if(typeof identity!=='string'||identity!==config.vars[b.name])throw Error('Unexpected setting for '+b.name);}
    result.set(b.name,identity);
  }
  if([...expected.keys()].some(k=>!result.has(k)))throw Error('This Worker is missing required LevelTwo360 settings. Setup stopped to protect existing tours. Give your site owner the build number.');
  return JSON.stringify([...result].sort(([a],[b])=>a.localeCompare(b)));
}

// Stage before migrating. Changing traffic is the final write. An ambiguous
// API response is reconciled by reading the active deployment, never replayed.
export async function guardedUpdate({config,readActive,readVersion,readLatest,stage,migrate,promote}){
  const start=await readActive();
  const identity=bindingIdentity(await readVersion(start.version),config);
  const check=async()=>{
    const live=await readActive();
    if(live.deployment!==start.deployment||live.version!==start.version)throw Error('Deployment changed during the update. Reinspect before continuing.');
  };
  if(bindingIdentity(await readLatest(),config)!==identity)throw Error('Dormant Worker bindings differ from the active revision. Stopped before staging or migration.');
  const candidate=await stage();
  if(!uuid.test(candidate)||candidate===start.version||bindingIdentity(await readVersion(candidate),config)!==identity)throw Error('Staged Worker bindings differ from the reviewed revision.');
  await check();await migrate();await check();
  try{await promote(candidate);}catch(error){if((await readActive()).version!==candidate)throw error;}
  if((await readActive()).version!==candidate)throw Error('Activation could not be confirmed. Inspect deployment history.');
  return {rollback:start.version,candidate};
}

