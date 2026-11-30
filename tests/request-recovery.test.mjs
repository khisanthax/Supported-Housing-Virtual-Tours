import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRequest} from '../sharing/request-recovery.js';

test('a truncated response body and temporary gateway page recover once',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;return calls===1?new Response('{'):Response.json({room:'kitchen'});
  });
  assert.deepEqual(await recoverRequest('/test'),{room:'kitchen'});
  assert.equal(calls,2);
});

test('a write requires a stable identifier and a retry reuses its body',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(_url,opts)=>{
    requests.push([opts.headers['Idempotency-Key'],opts.body]);
    return requests.length===1 ? new Response('<html>Unavailable</html>',{status:503,headers:{'Retry-After':'0'}}) : Response.json({revision:2});
  });
  await assert.rejects(recoverRequest('/test',{method:'POST'}),/identifier/);
  assert.deepEqual(await recoverRequest('/test',{method:'POST',headers:{'Idempotency-Key':'fixture'},body:'one edit'}),{revision:2});
  assert.deepEqual(requests,[['fixture','one edit'],['fixture','one edit']]);
});

test('authorization, conflicts, throttling and long retry hints return control immediately',async t=>{
  for(const status of [401,403,404,409,429,503]){
    const mock=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status,headers:{'Retry-After':'60'}}));
    await assert.rejects(recoverRequest('/test'),error=>error.status===status);
    assert.equal(mock.mock.callCount(),1);mock.mock.restore();
  }
});

test('persistent interruption exhausts two requests and permits manual retry',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503,headers:{'Retry-After':'0'}}));
  await assert.rejects(recoverRequest('/test'),error=>error.temporary && error.status===503);
  assert.equal(mock.mock.callCount(),2);
});
