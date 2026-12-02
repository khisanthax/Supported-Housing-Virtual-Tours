import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {checkCopy} from '../official/check-install-copy.mjs';

test('an empty or partial destination fails until a complete reviewed copy is committed', t=>{
  const root=mkdtempSync(join(tmpdir(),'lt360-copy-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  function repo(name) {
    const dest=join(root,name);mkdirSync(dest);
    function git(...args){return execFileSync('git',['-C',dest,'-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgsign=false',...args],{encoding:'utf8'}).trim();}
    git('init','-q','-b','main');return {dest,git};
  }
  const src=repo('source'),dst=repo('agency');
  function add(r,name,body){writeFileSync(join(r.dest,name),body);r.git('add',name);}
  add(src,'README.md','approved');add(src,'wrangler.jsonc','{}');add(src,'worker.js','// reviewed');
  add(src,'package.json','{"name":"template","scripts":{"deploy":"reviewed"}}');src.git('commit','-qm','source');
  const check=()=>checkCopy(src.dest,src.git('rev-parse','HEAD'),dst.dest);
  assert.throws(check,/no commit/);
  add(dst,'README.md','agency');add(dst,'wrangler.jsonc','{"name":"agency"}');dst.git('commit','-qm','partial');
  assert.throws(check,/Missing: worker.js/);
  add(dst,'worker.js','// changed');dst.git('commit','-qm','mismatch');assert.throws(check,/Changed: worker.js/);
  add(dst,'worker.js','// reviewed');add(dst,'package.json','{"name":"agency","scripts":{"deploy":"changed"}}');dst.git('commit','-qm','changed deploy command');
  assert.throws(check,/Changed: package.json/);
  add(dst,'package.json','{"scripts":{"deploy":"reviewed"},"name":"agency"}');dst.git('commit','-qm','provider rename');assert.match(check(),/Source files present/);
  add(dst,'extra.js','// unexpected');dst.git('commit','-qm','extra');assert.throws(check,/Extra: extra.js/);
});
