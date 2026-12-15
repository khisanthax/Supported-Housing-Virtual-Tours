// Read-only check of the built assets that an installation will actually serve.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]??'.');
const expected='a519ba43fdfdc321d999502170cf4c8664e0e945c80e65029f0e87b80a53be82';
const source=await readFile(join(root,'dist/vendor/backup-crypto.js'));
assert.equal(createHash('sha256').update(source).digest('hex'),expected,'Unexpected or unpatched ZIP reader. Hold this build.');
const served=await readFile(join(root,'cloudflare/generated/staff/editor/vendor/backup-crypto.js'));
const prefix=served.subarray(0,served.length-source.length);
assert.ok(served.subarray(prefix.length).equals(source),'Different served bundle');
assert.ok(!prefix.length||/^\/\*![\s\S]*?\*\/\s*$/.test(prefix.toString())&&prefix.indexOf('*/')===prefix.lastIndexOf('*/'),'Unexpected executable prefix');
for(const name of ['private-tour.js','photo-privacy.js','encrypted-backup.js']){
 assert.deepEqual(await readFile(join(root,'cloudflare/generated/staff/editor',name)),await readFile(join(root,'dist',name)));
}
await readFile(join(root,'cloudflare/bootstrap-password-admin.mjs'));
for (const name of ['factor-ui.js','staff-login.js','staff-accounts.js','gallery.js']) {
  const built=await readFile(join(root,'cloudflare/generated/sharing',name));
  assert.deepEqual(built,await readFile(join(root,'cloudflare',name)),'Check the shipped account screens');
}
const c=JSON.parse(await readFile(join(root,'wrangler.jsonc'),'utf8'));
assert.equal(c.vars.OFFICIAL_DEPLOY,'1');assert.equal(c.vars.TOUR_UAC,'1');assert.equal(c.vars.STAFF_AUTH_MODE,'password');
assert.equal(c.d1_databases.length,1);assert.equal(c.kv_namespaces.length,1);assert.equal(c.durable_objects.bindings.length,1);
assert.ok(!Object.keys(c.vars).some(k=>k.startsWith('SUPPORT_')));assert.equal(c.preview_urls,false);
console.log('PASS served backup reader, clean intake modules, isolated binding declarations and inactive Help Hub. Live binding ownership still needs verification.');

