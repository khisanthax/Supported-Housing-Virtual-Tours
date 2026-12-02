// Read committed Git objects only. Never run code from the destination checkout.
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';

function git(directory, ...args) {
  return execFileSync('git', ['-C', directory, ...args], {encoding:'utf8', stdio:['ignore','pipe','pipe']});
}

function files(directory, revision) {
  return new Map(git(directory,'ls-tree','-r','-z',revision).split('\0').filter(Boolean).map(entry=>{
    const split=entry.indexOf('\t');
    return [entry.slice(split+1),entry.slice(0,split)];
  }));
}

export function checkCopy(template, approvedCommit, destination, branch='main') {
  if(!/^[0-9a-f]{40}$/.test(approvedCommit)) throw Error('Supply the full reviewed template commit.');
  const approved=files(template,approvedCommit);
  git(destination,'rev-parse','--git-dir');
  git(destination,'check-ref-format','refs/heads/'+branch);
  const ref='refs/heads/'+branch;
  let head;
  try { head=git(destination,'rev-parse','--verify',ref+'^{commit}').trim(); }
  catch { throw Error('The selected branch has no commit here. Check the linked repository and branch before retrying.'); }
  const actual=files(destination,head);
  const issues=[];
  for(const [name,object] of approved) {
    if(!actual.has(name)) issues.push('Missing: '+name);
    // Cloudflare can write installation-specific config and README during setup.
    else if(actual.get(name)!==object) {
      const customized=['wrangler.jsonc','README.md'].includes(name);
      if(name==='package.json' && actual.get(name).startsWith('100644 blob ')){
        const source=JSON.parse(git(template,'show',approvedCommit+':package.json'));
        const copy=JSON.parse(git(destination,'show',head+':package.json'));
        if(typeof copy.name==='string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(copy.name) &&
           isDeepStrictEqual({...copy,name:source.name},source))continue;
      }
      if(!customized || !actual.get(name).startsWith('100644 blob ')) issues.push('Changed: '+name);
    }
  }
  for(const name of actual.keys()) if(!approved.has(name)) issues.push('Extra: '+name);
  if(issues.length) throw Error('Review this copy before retrying.\n'+issues.join('\n'));
  return 'Source files present at '+head+'. Verify the saved Worker, bindings, build settings and GitHub App access separately.';
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try { console.log(checkCopy(...process.argv.slice(2))); }
  catch(error) {console.error(error.message);process.exitCode=1;}
}
