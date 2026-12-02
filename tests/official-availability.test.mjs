import test from 'node:test';
import assert from 'node:assert/strict';
import {officialRequest} from '../cloudflare/official-installation.mjs';

const origin='https://synthetic.agency.workers.dev';
const req=new Request(origin+'/api/staff/shares/fixture',{method:'DELETE'});
const claimed={installation_id:'a'.repeat(32),origin,guest_key:'b'.repeat(64),restoring:0};

for(const actor of [false,true]) {
  test('installation gate reports a safe reason and checks again on retry at '+(actor?'object':'worker'),async()=>{
    for(const [result,code] of [[new Error('private database details'),'INSTALL_STATE_UNAVAILABLE'],
      [null,'INSTALL_STATE_UNAVAILABLE'],[{restoring:0},'SETUP_INCOMPLETE'],[{...claimed,restoring:1},'INSTALL_MAINTENANCE']]) {
      let row=result,served=0;
      const env={DB:{withSession:()=>({prepare:()=>({first:async()=>{if(row instanceof Error)throw row;return row;}})})}};
      const call=()=>officialRequest(req,env,()=>{served++;return new Response('ok');},undefined,actor);
      const refused=await call();
      assert.equal(refused.status,503);assert.equal(refused.headers.get('X-Error-Code'),code);
      assert.equal(refused.headers.get('X-Install-Gate'),actor?'object':'worker');
      assert.equal(refused.headers.get('Cache-Control'),'no-store');
      assert.doesNotMatch(await refused.text(),/private database details|guest_key/);
      assert.equal(served,0);
      row=claimed;assert.equal((await call()).status,200);assert.equal(served,1);
    }
  });
}
