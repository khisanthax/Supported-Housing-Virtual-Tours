// Maintainer preflight. Uses local synthetic runtimes only. Never deploys.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..');
const [sample,template]=process.argv.slice(2);
if(!sample||!template)throw Error('Supply the approved six-room synthetic ZIP and a built, unpublished agency template directory.');
const fixture=resolve(sample),candidate=resolve(template);
if(!existsSync(fixture)||!existsSync(join(candidate,'cloudflare/generated')))throw Error('Missing sample or template build.');
const out=mkdtempSync(join(tmpdir(),'lt360-pilot-gates-'));
function run(script,args=[],env={}){
 const result=spawnSync(process.execPath,[script,...args],{cwd:root,stdio:'inherit',env:{...process.env,...env}});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error('HOLD: '+script+' failed');
}
run('cloudflare/prepare.mjs');
run('official/verify-assets.mjs',[root]);run('official/verify-assets.mjs',[candidate]);
run('--test',['tests/*.test.mjs']);
run('official/acceptance.mjs',['--browser']);
run('official/acceptance.mjs',['--browser'],{LT360_ACCEPTANCE_ROOT:candidate});
run('official/six-room-acceptance.mjs',[fixture,out]);
run('local/browser-test.mjs',[],{LOCAL_TEST_OUTPUT:out});
run('local/migration-test.mjs',[join(out,'synthetic-roundtrip.shtour.zip')],{LOCAL_TEST_OUTPUT:out});
console.log('Synthetic software checks passed. G01, G02, G03, G05 and G06 still need agency witnesses. G04 needs agency legal review. Private test output:',out);

