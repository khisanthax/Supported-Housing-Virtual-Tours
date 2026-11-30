import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unstable_readConfig} from 'wrangler';
import {activeDeployment,guardedUpdate} from './update-guard.mjs';

const configPath=process.argv[2]??'wrangler.jsonc';
const config=unstable_readConfig({config:configPath});
const db=config.d1_databases[0],kv=config.kv_namespaces[0],actor=config.durable_objects.bindings[0];
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
if(config.d1_databases.length!==1||config.kv_namespaces.length!==1||config.durable_objects.bindings.length!==1||
   db?.binding!=='DB'||kv?.binding!=='PHOTOS'||!uuid.test(db.database_id)||db.database_id==='00000000-0000-0000-0000-000000000001'||
   !/^[\da-f]{32}$/.test(kv.id)||kv.id==='00000000000000000000000000000001'||db.preview_database_id===db.database_id||kv.preview_id===kv.id||
   actor?.name!=='STAFF_LOGIN'||actor.class_name!=='StaffLogin'||actor.script_name||config.vars.OFFICIAL_DEPLOY!=='1'||
   config.workers_dev!==true||config.preview_urls!==false||config.assets?.binding!=='ASSETS'||!config.compatibility_flags.includes('nodejs_compat')){
  console.error('Deploy stopped before contacting Cloudflare. Verify the agency Worker name and its own D1, KV and login bindings.');process.exit(1);
}
const bin=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
function cli(args){
  try{return execFileSync(process.execPath,[bin,...args,'--config',configPath],{encoding:'utf8',windowsHide:true,stdio:'pipe',maxBuffer:8*1024*1024});}
  catch{throw Error('Wrangler '+args.slice(0,2).join(' ')+' failed. Inspect the build status and target before retrying.');}
}
async function main(){
  let account=config.account_id??process.env.CLOUDFLARE_ACCOUNT_ID;
  if(!account){const accounts=JSON.parse(cli(['whoami','--json'])).accounts;if(accounts?.length===1)account=accounts[0].id;}
  if(!/^[\da-f]{32}$/.test(account??''))throw Error('Choose the agency Cloudflare account explicitly.');
  const token=process.env.CLOUDFLARE_API_TOKEN??JSON.parse(cli(['auth','token','--json'])).token;
  if(!token)throw Error('The deployment credential is unavailable.');
  async function api(path,{body,allowMissing=false}={}){
    const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    const j=await r.json();
    if(allowMissing&&r.status===404&&j.errors?.some(e=>e.code===10007))return null;
    if(!r.ok||!j.success)throw Error('Cloudflare preflight or update failed (HTTP '+r.status+', codes '+(j.errors??[]).map(e=>e.code).join(',')+').');
    return j.result;
  }
  const root='/workers/scripts/'+encodeURIComponent(config.name);
  const history=()=>api(root+'/deployments');
  const query=async sql=>(await api('/d1/database/'+db.database_id+'/query',{body:{sql}}))[0].results;
  const migrate=()=>cli(['d1','migrations','apply','DB','--remote']);
  const domain=await api('/workers/subdomain');
  const origin='https://'+config.name+'.'+domain.subdomain+'.workers.dev';
  const settings=await api(root+'/settings',{allowMissing:true});
  if(settings===null){
    const tables=await query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'");
    if(tables.length||(await api('/storage/kv/namespaces/'+kv.id+'/keys?limit=10')).length)throw Error('First installation needs a new Worker and empty agency storage. Inspect existing resources before retrying.');
    migrate();
    if(await api(root+'/settings',{allowMissing:true})!==null)throw Error('Another deployment created this Worker. Inspect before retrying.');
    cli(['deploy','--keep-vars=false']);
  }else{
    // Never migrate a database just because it appears in a repository config.
    // First match it to the running Worker, then check the stored installation origin.
    const readVersion=async id=>{const v=await api(root+'/versions/'+id);if(v.id!==id)throw Error('Unexpected version response.');return v.resources.bindings;};
    const result=await guardedUpdate({config,readActive:async()=>activeDeployment(await history()),readVersion,readLatest:async()=>(await api(root+'/settings')).bindings,
      stage:async()=>{
        const rows=await query('SELECT origin FROM official_installation');
        if(rows.length>1||rows.some(r=>r.origin!==origin))throw Error('Stored installation origin differs from this Worker.');
        const output=cli(['versions','upload','--keep-vars=false','--message','Agency update pending binding verification']);
        const id=output.match(/Worker Version ID:\s*([\da-f-]{36})/i)?.[1];
        if(!id)throw Error('Cannot identify staged Worker. Traffic has not been promoted.');
        return id;
      },migrate,promote:id=>api(root+'/deployments',{body:{strategy:'percentage',versions:[{version_id:id,percentage:100}]}})});
    console.log('Verified activation. Rollback Worker version: '+result.rollback);
  }
  console.log('LevelTwo360 is online. Open '+origin+' or choose Visit in Cloudflare.');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

