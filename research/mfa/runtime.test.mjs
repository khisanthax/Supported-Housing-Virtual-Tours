// Compatibility smoke test. Bundle the verifier in memory and execute it inside
// one local SQLite-backed Object. No credentials, D1 bindings or deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { virtualDevice } from './lab.mjs';

test('local workerd Object runs TOTP and verifies Chromium registration and assertion', async t => {
  const config = JSON.parse(readFileSync(new URL('../../wrangler.jsonc', import.meta.url)));
  const bundle = await build({
    stdin: { resolveDir: import.meta.dirname, contents: `
      import { otp, origin } from './factors.mjs';
      import { generateRegistrationOptions, generateAuthenticationOptions,
        verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
      const rpID = new URL(origin).hostname;
      export default { fetch(req, env) { return env.LAB.getByName('synthetic').fetch(req); } };
      export class Lab {
        async fetch(req) {
          const response = await req.json();
          if (!response) {
            if (otp(Buffer.from('12345678901234567890'), 1, 8) !== '94287082') throw Error('OTP');
            this.options = await generateRegistrationOptions({
              rpName: 'Synthetic lab', rpID, userName: 'synthetic', supportedAlgorithmIDs: [-7],
              authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
            });
            return Response.json(this.options);
          }
          const check = { response, expectedChallenge: this.options.challenge,
            expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };
          if (!this.credential) {
            const registration = await verifyRegistrationResponse(check);
            if (!registration.verified) throw Error('Registration');
            this.credential = registration.registrationInfo.credential;
            this.options = await generateAuthenticationOptions({ rpID, userVerification: 'required',
              allowCredentials: [{ id: this.credential.id }] });
            return Response.json(this.options);
          }
          const result = await verifyAuthenticationResponse({ ...check, credential: this.credential });
          return Response.json(result.verified && result.authenticationInfo.userVerified);
        }
      }
    ` },
    format: 'esm', platform: 'browser', external: ['node:*'], bundle: true, write: false,
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'lab', modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    durableObjects: { LAB: { className: 'Lab', useSQLite: true } },
  }] }));
  t.after(() => runtime.dispose());
  const device = await virtualDevice();
  t.after(() => device.close());
  async function post(value) {
    const response = await runtime.dispatchFetch('https://lab.invalid/', {
      method: 'POST', body: JSON.stringify(value),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const registration = await device.register(await post(null));
  const assertion = await device.sign(await post(registration));
  assert.equal(await post(assertion), true);
});
