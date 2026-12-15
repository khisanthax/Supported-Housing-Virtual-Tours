import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { hashStaffPassword } from '../../cloudflare/staff-password.mjs';
import { Factors, origin, otp, random } from './factors.mjs';

const source = new URL('../../cloudflare/worker.mjs', import.meta.url);
const username = 'synthetic.admin';
const login = '/api/staff/sign-in';
const complete = '/api/staff/lab-finish';

// Keep the baseline untouched. Load a distinct, in-memory copy for the two-factor cases.
// Fail closed on source drift. No source or generated Worker is written to disk.
async function loadWorker(kind) {
  if (kind === 'password') return import(source.href);
  const target = source.href + '?synthetic-mfa';
  const hook = registerHooks({ load(url, context, next) {
    if (url !== target) return next(url, context);
    let code = readFileSync(source, 'utf8');
    const insertAfter = (marker, addition) => {
      assert.equal(code.split(marker).length, 2, 'Review changed sign-in code');
      code = code.replace(marker, marker + '\n' + addition);
    };
    insertAfter("if (!valid || !account || account.disabled) fail(401,'Sign-in failed.');",
      'return env.lab.begin(username, account.revision);');
    insertAfter("const db=env.DB.withSession('first-primary');",
      "if (privateStaffOnly && method==='POST' && path==='" + complete + "') return env.lab.finish(await json(request,8192));");
    return { format: 'module', source: code, shortCircuit: true };
  } });
  try { return await import(target); } finally { hook.deregister(); }
}

// Like tests/local-staff-accounts.test.mjs, run prepared statements and atomic
// batches locally, including the app's login limits, role and session checks.
function localD1(db) {
  return {
    withSession(mode) { assert.equal(mode, 'first-primary'); return this; },
    prepare(sql) {
      return { bind(...args) {
        const statement = db.prepare(sql);
        return {
          first: () => statement.get(...args),
          all: () => ({ results: statement.all(...args) }),
          run: () => statement.columns().length ? { results: statement.all(...args) } :
            { meta: statement.run(...args) },
        };
      } };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const result = statements.map(s => s.run());
        db.exec('COMMIT');
        return result;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}

export async function virtualDevice() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // All browser traffic stays in Playwright. No DNS or real account required.
    await page.route('**/*', route => route.request().url() === origin + '/' ?
      route.fulfill({ contentType: 'text/html', body: '<title>Local MFA lab</title>' }) : route.abort());
    await page.goto(origin);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    } });
    return {
      register: options => page.evaluate(async json => (await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(json),
      })).toJSON(), options),
      sign: options => page.evaluate(async json => (await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(json),
      })).toJSON(), options),
      lose: () => cdp.send('WebAuthn.clearCredentials', { authenticatorId }),
      close: () => browser.close(),
    };
  } catch (error) { await browser.close(); throw error; }
}

export async function lab(kind, openDevice = virtualDevice) {
  assert.ok(['password', 'totp', 'passkey'].includes(kind));
  const { default: worker, StaffLogin } = await loadWorker(kind);
  const db = new DatabaseSync(':memory:');
  for (const schema of ['schema', 'uac-schema', 'uploads-schema', 'diagnostics-schema']) {
    db.exec(readFileSync(new URL('../../cloudflare/' + schema + '.sql', import.meta.url), 'utf8'));
  }
  const password = random();
  db.prepare("INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,'administrator')")
    .run(username, hashStaffPassword(password));
  const factors = kind === 'password' ? null : new Factors(db, kind, username);
  const device = kind === 'passkey' ? await openDevice() : null;
  const calls = { public: 0, api: 0, hash: 0 };
  const actors = new Map();
  const env = {
    SYNTHETIC_EDGE_PILOT: '1', PILOT_ORIGIN: origin, GUEST_CODE_KEY: 'a'.repeat(64),
    STAFF_AUTH_MODE: 'password', STAFF_ACCOUNTS: '1', TOUR_API_BACKEND: 'durable-object',
    TOUR_UAC: '1', DIAGNOSTICS_ENABLED: '1', SCHEMA_REQUIRED: '4', APP_BUILD: 'abcdef12',
    DB: localD1(db), lab: factors, STAFF_LOGIN: { getByName(name) {
      assert.ok(['tour-api-uac-v1', 'password-hash-v1'].includes(name));
      if (!actors.has(name)) actors.set(name, new StaffLogin(null, env));
      return { fetch(request) {
        calls[name === 'password-hash-v1' ? 'hash' : 'api']++;
        return actors.get(name).fetch(request);
      } };
    } },
  };
  const request = async (path, body, cookie = '', from = origin) => {
    calls.public++;
    const response = await worker.fetch(new Request(origin + path, {
      method: body ? 'POST' : 'GET', headers: {
        Origin: from, Cookie: cookie, 'Content-Type': 'application/json', 'CF-Connecting-IP': 'synthetic',
      }, body: JSON.stringify(body),
    }), env);
    const status = response.status;
    const data = await response.json();
    const set = response.headers.get('Set-Cookie');
    if (set && status === 200) {
      assert.match(set, /^__Host-sht_staff=/);
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(set.includes(flag));
    }
    return { status, data, cookie: set?.split(';')[0] };
  };
  let seed;
  return {
    db, calls, factors, device,
    async enroll(grant) {
      const { options, confirm } = await factors.enrollment(grant);
      if (device) return confirm(await device.register(options));
      seed = options.seed;
      return confirm(otp(seed));
    },
    proof: options => device ? device.sign(options) : otp(seed),
    lose: async () => { seed = undefined; await device?.lose(); },
    start: (input = password) => request(login, { username, password: input }),
    finish: (body, from) => request(complete, body, '', from),
    me: cookie => request('/api/staff/me', undefined, cookie),
    close: async () => { db.close(); await device?.close(); },
  };
}

// Simulate spacing between attempts without sleeping or changing system time.
export function clock() {
  const original = Date.now;
  let now = 1800000015000;
  Date.now = () => now;
  return { tick: (ms = 60000) => { now += ms; }, restore: () => { Date.now = original; } };
}
