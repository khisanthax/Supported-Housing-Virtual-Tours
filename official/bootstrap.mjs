import {createHash, randomUUID} from 'node:crypto';
import {activeDeployment} from './update-guard.mjs';

// Observed on all three Cloudflare-created dashboard versions. A changed provider
// stub needs a new review. The digest alone is not installation identity.
const stub = '8fd501a14044ad156bde7244072b12d71f0573ee403fef0679503d31dd27ba1c';
const stopped = message => new Error('Setup stopped. ' + message + ' Give your site owner the build number.');
export const seedBindings = list => Array.isArray(list) && list.length === 1 &&
  list[0].name === 'TEMPORARY_ADMIN_PASSWORD' && list[0].type === 'secret_text';

export function verifySeed(history, versions, settings) {
  const active = activeDeployment(history);
  const ordered = [...versions].sort((a,b) => a.number-b.number);
  if (!seedBindings(settings.bindings) || ordered.length < 1 || ordered.length > 6 ||
      active.version !== ordered.at(-1).id || history.deployments.length !== ordered.length ||
      new Set(history.deployments.map(d=>d.versions?.[0]?.version_id)).size !== ordered.length)
    throw stopped('The starting Worker has unexpected deployment history.');
  for (const [i,v] of ordered.entries()) {
    const script = v.resources?.script;
    const bindings = v.resources?.bindings;
    if (v.number !== i+1 || v.metadata?.source !== 'dash' || script?.last_deployed_from !== 'dash_template' ||
        script.etag !== stub || !(i===ordered.length-1 ? seedBindings(bindings) : bindings?.length===0) ||
        !history.deployments.some(d=>d.versions?.length===1 && d.versions[0].version_id===v.id && d.versions[0].percentage===100))
      throw stopped('This Worker has code or settings outside a new Cloudflare install.');
  }
  return {version:active.version,deployment:active.deployment,created:ordered[0].metadata.created_on};
}

export function verifyStores(config, db, kv, seed) {
  const name = config.name, expected = config.d1_databases[0];
  if (!db || db.uuid !== expected.database_id || db.name !== expected.database_name ||
      ![name,name+'-db'].includes(db.name) || kv?.id !== config.kv_namespaces[0].id ||
      ![name,name+'-photos'].includes(kv.title))
    throw stopped('Choose a new database and photo store named for this project.');
  if (seed && !(Math.abs(Date.parse(db.created_at)-Date.parse(seed.created)) <= 300000))
    throw stopped('The database was not created with this Worker.');
}

// This temporary table exists only while provisioning. Its name binds the
// lock to one database. The row pins the account, origin and both storage IDs. CTAS acquires an
// exclusive first claim. A crash leaves a bounded lease for the same installer.
export function checkpoint(identity) {
  return 'lt360_bootstrap_'+createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
export async function bootstrap({table, identity, seed, readSeed, query, keys, migrate, deploy, verifyLive}) {
  const ticket = randomUUID();
  const version = seed?.version ?? 'absent';
  if (![table,identity].every(value=>/^lt360_bootstrap_[a-f0-9]{64}$/.test(value)) || !/^(absent|[0-9a-f-]{36})$/.test(version)) throw stopped('Invalid installation identity.');
  const tables = async () => (await query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'")).map(r=>r.name);
  async function checkSeed() {
    if (JSON.stringify(await readSeed()) !== JSON.stringify(seed)) throw stopped('The Worker changed during setup.');
    if ((await keys()).length) throw stopped('The photo store already has files.');
  }
  await checkSeed();
  const names = await tables();
  if (!names.length) {
    if((await query("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' LIMIT 1")).length)
      throw stopped('The database already contains saved objects.');
    await query(`CREATE TABLE ${table} AS SELECT '${version}' AS version, '${identity}' AS installation, '${ticket}' AS owner, unixepoch()+1800 AS expires`);
  } else {
    if (!names.includes(table)) throw stopped('The database already contains data from another setup.');
    // Do not restart initialization over an enrolled or populated database.
    const defaults = new Map([['d1_migrations','1'],['app_migrations','1'],['official_setup_window','id=1'],
      ['uploads_gallery',"id=1 AND apartments='[]' AND revision=0 AND changed_by='migration'"],
      ['diagnostic_settings',"id=1 AND level='normal' AND days=7 AND max_rows=2000"]]);
    for (const name of names.filter(n=>n!==table)) {
      if (!/^[a-z_0-9]+$/.test(name) || (await query(`SELECT 1 FROM "${name}" WHERE NOT (${defaults.get(name)??'0'}) LIMIT 1`)).length)
        throw stopped('The database contains existing records. Setup will not replace them.');
    }
    const rows = await query(`UPDATE ${table} SET owner='${ticket}', expires=unixepoch()+1800 WHERE installation='${identity}' AND version='${version}' AND expires<=unixepoch() RETURNING owner`);
    if (rows.length!==1) throw stopped('Another install is active or the saved setup belongs to a different Worker version. Wait before retrying.');
  }
  try {
    await checkSeed();
    await migrate();
    await checkSeed();
    if (!(await query(`SELECT 1 FROM ${table} WHERE owner='${ticket}' AND expires>unixepoch()`)).length) throw stopped('The setup lock expired.');
    await deploy();
    await verifyLive();
    await query('DROP TABLE '+table);
  } catch (error) {
    await query(`UPDATE ${table} SET expires=0 WHERE owner='${ticket}'`).catch(()=>{});
    throw error;
  }
}
