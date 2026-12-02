import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {experimental_readRawConfig,unstable_readConfig} from 'wrangler';
import {activeDeployment,bindingIdentity,guardedUpdate,checkInstallConfig} from './update-guard.mjs';

import {bootstrap,checkpoint,seedBindings,verifySeed,verifyStores} from './bootstrap.mjs';

const configPath=process.argv[2]??'wrangler.jsonc';
try {
  const {rawConfig,redirected}=experimental_readRawConfig({config:configPath});
  if(redirected)throw Error('Deploy stopped before contacting Cloudflare. Check which settings file the build uses.');
  checkInstallConfig(rawConfig,configPath,fileURLToPath(new URL('../',import.meta.url)));
} catch(error){console.error(error.message);process.exit(1);}
const config=unstable_readConfig({config:configPath});
const db=config.d1_databases[0],kv=config.kv_namespaces[0],actor=config.durable_objects.bindings[0];
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
if(config.d1_databases.length!==1||config.kv_namespaces.length!==1||config.durable_objects.bindings.length!==1||
   db?.binding!=='DB'||kv?.binding!=='PHOTOS'||!uuid.test(db.database_id)||db.database_id==='00000000-0000-0000-0000-000000000001'||
   !/^[\da-f]{32}$/.test(kv.id)||kv.id==='00000000000000000000000000000001'||db.preview_database_id===db.database_id||kv.preview_id===kv.id||
   config.migrations?.length!==1||config.migrations[0].tag!=='staff-login-v1'||
   JSON.stringify(config.migrations[0].new_sqlite_classes)!=='["StaffLogin"]'||
   Object.keys(config.migrations[0]).some(k=>!['tag','new_sqlite_classes'].includes(k))||
   actor?.name!=='STAFF_LOGIN'||actor.class_name!=='StaffLogin'||actor.script_name||config.vars.OFFICIAL_DEPLOY!=='1'||
   config.workers_dev!==true||config.preview_urls!==false||config.assets?.binding!=='ASSETS'||!config.compatibility_flags.includes('nodejs_compat')){
  console.error('Deploy stopped before contacting Cloudflare. Verify the agency Worker name and its own D1, KV and login bindings.');process.exit(1);
}
const bin=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
function cli(args){
  try{return execFileSync(process.execPath,[bin,...args,'--config',configPath],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:240000,maxBuffer:8*1024*1024});}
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
  const readVersion=async id=>{const v=await api(root+'/versions/'+id);if(v.id!==id)throw Error('Unexpected version response.');return v;};
  const table=checkpoint([account,db.database_id]);
  const identity=checkpoint([account,origin,db.database_id,kv.id]);
  if(settings===null || seedBindings(settings.bindings)){
    const readSeed=async()=>{
      const current=await api(root+'/settings',{allowMissing:true});
      if(current===null)return null;
      const versions=(await api(root+'/versions?per_page=7')).items;
      if(!Array.isArray(versions)||versions.length>6)throw Error('This Worker has an existing version history. Contact your site owner.');
      return verifySeed(await history(),await Promise.all(versions.map(v=>readVersion(v.id))),current);
    };
    const seed=await readSeed();
    if((settings===null)!==(seed===null))throw Error('The Worker changed before setup started.');
    verifyStores(config,await api('/d1/database/'+db.database_id),await api('/storage/kv/namespaces/'+kv.id),seed);
    await bootstrap({table,identity,seed,readSeed,query,keys:()=>api('/storage/kv/namespaces/'+kv.id+'/keys?limit=10'),
      migrate,deploy:()=>cli(['deploy','--keep-vars=false']),verifyLive:async()=>{
        const active=activeDeployment(await history());
        const bindings=(await readVersion(active.version)).resources.bindings;
        if(bindingIdentity(bindings,config)!==bindingIdentity((await api(root+'/settings')).bindings,config) ||
           (seed && !bindings.some(b=>b.name==='TEMPORARY_ADMIN_PASSWORD' && b.type==='secret_text')))
          throw Error('The deployed Worker settings could not be confirmed.');
      }});
  }else{
    const result=await guardedUpdate({config,readActive:async()=>activeDeployment(await history()),readVersion:async id=>(await readVersion(id)).resources.bindings,readLatest:async()=>(await api(root+'/settings')).bindings,
      stage:async()=>{
        if((await query('SELECT 1 FROM official_restore LIMIT 1')).length)
          throw Error('A backup or restore is in progress. Wait for it to finish before updating the site.');
        const rows=await query('SELECT origin FROM official_installation');
        if(rows.length>1||rows.some(r=>r.origin!==origin))throw Error('Stored installation origin differs from this Worker.');
        const output=cli(['versions','upload','--keep-vars=false','--message','Agency update pending binding verification']);
        const id=output.match(/Worker Version ID:\s*([\da-f-]{36})/i)?.[1];
        if(!id)throw Error('Cannot identify staged Worker. Traffic has not been promoted.');
        return id;
      },migrate,promote:id=>api(root+'/deployments',{body:{strategy:'percentage',versions:[{version_id:id,percentage:100}]}})});
    // Finish a bootstrap whose deploy succeeded but whose final API reply was lost.
    if((await query("SELECT name FROM sqlite_schema WHERE type='table' AND name='"+table+"'")).length){
      const rows=await query('SELECT installation,expires FROM '+table);
      if(rows.length===1 && rows[0].installation===identity && rows[0].expires<Date.now()/1000)await query('DROP TABLE '+table);
    }
    console.log('Verified activation. Rollback Worker version: '+result.rollback);
  }
  console.log('LevelTwo360 is online. Open '+origin+' or choose Visit in Cloudflare.');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

