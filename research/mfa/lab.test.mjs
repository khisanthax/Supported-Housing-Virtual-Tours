import test from 'node:test';
import assert from 'node:assert/strict';
import { hashStaffPassword } from '../../cloudflare/staff-password.mjs';
import { lab, clock } from './lab.mjs';
import { otp, random } from './factors.mjs';

async function setup(t, kind) {
  const f = await lab(kind);
  const time = clock();
  t.after(async () => { time.restore(); await f.close(); });
  const recovery = await f.enroll();
  const pending = async () => {
    time.tick();
    const response = await f.start();
    assert.equal(response.status, 202);
    assert.ok(!response.cookie);
    return response.data;
  };
  const proof = async () => {
    const { ticket, options } = await pending();
    return { ticket, proof: await f.proof(options) };
  };
  const signIn = async () => {
    const result = await f.finish(await proof());
    assert.equal(result.status, 200);
    assert.equal((await f.me(result.cookie)).status, 200);
    return result.cookie;
  };
  return { f, time, recovery, pending, proof, signIn };
}

function denied(response, status = 401) {
  assert.equal(response.status, status);
  assert.ok(!response.cookie);
}

test('RFC 6238 Appendix B, SHA-1 at 59 and 1111111109 seconds', () => {
  const seed = Buffer.from('12345678901234567890');
  assert.equal(otp(seed, 1, 8), '94287082');
  assert.equal(otp(seed, Math.floor(1111111109 / 30), 8), '07081804');
});

test('unmodified password baseline and existing throttle', async t => {
  const f = await lab('password');
  const time = clock();
  t.after(async () => { time.restore(); await f.close(); });
  const result = await f.start();
  assert.deepEqual(f.calls, { public: 1, api: 1, hash: 1 });
  assert.equal((await f.me(result.cookie)).status, 200);
  for (let i = 0; i < 7; i++) denied(await f.start(random()));
  denied(await f.start(), 429);
  assert.equal(f.calls.hash, 8);
});

test('wrong confirmation does not enroll, used time step cannot open another session', async t => {
  const f = await lab('totp');
  const time = clock();
  t.after(async () => { time.restore(); await f.close(); });
  const setup = await f.factors.enrollment();
  const step = Math.floor(Date.now() / 30000);
  const valid = [-1, 0, 1].map(offset => otp(setup.options.seed, step + offset));
  const wrong = ['000000', '100000', '200000', '300000'].find(code => !valid.includes(code));
  await assert.rejects(setup.confirm(wrong), { status: 401 });
  denied(await f.start());
  await f.enroll();
  denied(await f.finish({ ...(await f.start()).data, proof: f.proof() }));
  time.tick(30000);
  const code = f.proof();
  assert.equal((await f.finish({ ...(await f.start()).data, proof: code })).status, 200);
  denied(await f.finish({ ...(await f.start()).data, proof: code }));
  time.tick(60000);
  const stale = f.proof();
  time.tick(60000);
  denied(await f.finish({ ...(await f.start()).data, proof: stale }));
});

for (const kind of ['totp', 'passkey']) {
  test(kind + ' — password gate, failed proof, replay, expiry and session revocation', async t => {
    const { f, time, proof } = await setup(t, kind);
    denied(await f.start(random()));
    const invalid = await proof();
    const changed = kind === 'totp' ? 'bad' : structuredClone(invalid.proof);
    if (kind === 'passkey') changed.response.signature = random();
    denied(await f.finish({ ...invalid, proof: changed }));
    denied(await f.finish(invalid));
    const expired = await proof();
    time.tick(120000);
    denied(await f.finish(expired));
    const body = await proof();
    denied(await f.finish(body, 'https://wrong.invalid'), 403);
    assert.equal(f.db.prepare('SELECT count(*) n FROM staff_sessions').get().n, 0);
    const result = await f.finish(body);
    assert.equal(result.status, 200);
    denied(await f.finish(body));
    assert.equal((await f.me(result.cookie)).status, 200);
    const stale = await proof();
    f.db.exec('UPDATE staff_accounts SET revision=revision+1');
    denied(await f.finish(stale));
    denied(await f.me(result.cookie));
    const disabled = await proof();
    assert.throws(() => f.db.exec('UPDATE staff_accounts SET disabled=1'), /Last active Administrator/);
    f.db.prepare("INSERT INTO staff_accounts(username,password_verifier,role) VALUES('alternate',?,'administrator')")
      .run(hashStaffPassword(random()));
    f.db.exec("UPDATE staff_accounts SET disabled=1 WHERE username='synthetic.admin'");
    denied(await f.finish(disabled));
    denied(await f.start());
  });

  test(kind + ' — lost device, recovery-only grant, two revoked sessions and replacement', async t => {
    const { f, recovery, pending, proof, signIn } = await setup(t, kind);
    const cookies = [await signIn(), await signIn()];
    const old = await proof();
    await f.lose();
    await assert.rejects(f.factors.enrollment(), { status: 401 });
    denied(await f.finish({ ...(await pending()), recovery: random() }));
    const attempt = { ...(await pending()), recovery };
    const result = await f.finish(attempt);
    assert.equal(result.status, 202);
    assert.ok(!result.cookie);
    denied(await f.finish(attempt));
    denied(await f.finish(old));
    for (const cookie of cookies) denied(await f.me(cookie));
    denied(await f.me('__Host-sht_staff=' + result.data.grant));
    denied(await f.start());
    await f.enroll(result.data.grant);
    await assert.rejects(f.factors.enrollment(result.data.grant), { status: 401 });
    denied(await f.finish({ ...(await pending()), recovery }));
    denied(await f.finish({ ...(await pending()), proof: old.proof }));
    await signIn();
  });
}

test('WebAuthn rejects a valid assertion for another challenge', async t => {
  const { f, proof, pending } = await setup(t, 'passkey');
  const assertion = await proof();
  denied(await f.finish({ ...(await pending()), proof: assertion.proof }));
  assert.equal((await f.finish(assertion)).status, 200);
});

test('WebAuthn enrollment rejects a different origin and grants no session', async t => {
  const f = await lab('passkey');
  t.after(() => f.close());
  const setup = await f.factors.enrollment();
  const credential = await f.device.register(setup.options);
  const client = JSON.parse(Buffer.from(credential.response.clientDataJSON, 'base64url'));
  client.origin = 'https://wrong.invalid';
  credential.response.clientDataJSON = Buffer.from(JSON.stringify(client)).toString('base64url');
  await assert.rejects(setup.confirm(credential), { status: 401 });
  denied(await f.start());
});

test('a recovery grant expires without enabling password-only access', async t => {
  const { f, recovery, pending, time } = await setup(t, 'totp');
  const result = await f.finish({ ...(await pending()), recovery });
  assert.equal(result.status, 202);
  time.tick(120000);
  await assert.rejects(f.enroll(result.data.grant), { status: 401 });
  denied(await f.start());
});
