// Synthetic, single-account fixture. No persistent keys, real users or network endpoints.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const origin = 'https://synthetic-mfa.workers.dev';
const rpID = new URL(origin).hostname;
export const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const deny = () => { throw Object.assign(Error('Verification failed'), { status: 401 }); };
const step = () => Math.floor(Date.now() / 30000);

export function otp(seed, counter = step(), digits = 6) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', seed).update(bytes).digest();
  const value = mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff;
  return String(value % 10 ** digits).padStart(digits, '0');
}

function verifyCode(seed, input, last) {
  if (typeof input !== 'string' || !/^[0-9]{6}$/.test(input)) deny();
  const now = step();
  let found = -1;
  for (const counter of [now - 1, now, now + 1]) {
    if (timingSafeEqual(Buffer.from(otp(seed, counter)), Buffer.from(input))) found = counter;
  }
  if (found <= last) deny();
  return found;
}

const webauthn = () => import('@simplewebauthn/server');
async function verifyWeb(method, response, options, credential) {
  const api = await webauthn();
  try {
    const result = await api[method]({
      response, expectedChallenge: options.challenge, expectedOrigin: origin,
      expectedRPID: rpID, requireUserVerification: true, credential, supportedAlgorithmIDs: [-7],
    });
    if (result.verified) return result;
  } catch { /* Expose the same denial for malformed and invalid proofs. */ }
  deny();
}

// Only the test harness can initiate first enrollment. Replacement needs a recovery grant.
export class Factors {
  #pending = new Map();
  #factor;
  #recovery;
  #grant;
  #initial = true;

  constructor(db, kind, username) {
    this.db = db;
    this.kind = kind;
    this.username = username;
  }

  current(revision) {
    const row = this.db.prepare("SELECT revision FROM staff_accounts WHERE username=? AND disabled=0 AND password_verifier<>''").get(this.username);
    if (!row || (revision !== undefined && row.revision !== revision)) deny();
    return row.revision;
  }

  async enrollment(grant) {
    const revision = this.current();
    if (!this.#initial) {
      if (!grant || this.#grant?.hash !== digest(grant) || this.#grant.revision !== revision ||
          this.#grant.expires <= Date.now()) deny();
      this.#grant = null;
    }
    const options = this.kind === 'totp' ? { seed: randomBytes(20) } :
      await (await webauthn()).generateRegistrationOptions({
        rpName: 'Synthetic lab', rpID, userName: this.username, supportedAlgorithmIDs: [-7],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
    const expires = Date.now() + 120000;
    let used = false;
    return {
      options: structuredClone(options),
      confirm: async proof => {
        if (used || Date.now() >= expires) deny();
        used = true;
        let factor;
        if (this.kind === 'totp') {
          factor = { seed: options.seed, last: verifyCode(options.seed, proof, -1) };
        } else {
          const result = await verifyWeb('verifyRegistrationResponse', proof, options);
          factor = { credential: result.registrationInfo.credential, handle: options.user.id };
        }
        this.current(revision);
        if (Date.now() >= expires) deny();
        this.revoke();
        this.#initial = false;
        this.#factor = factor;
        const recovery = random();
        this.#recovery = digest(recovery);
        return recovery;
      },
    };
  }

  async begin(username, revision) {
    this.current(revision);
    const factor = this.#factor;
    if (!factor || username !== this.username) deny();
    const options = this.kind === 'totp' ? null :
      await (await webauthn()).generateAuthenticationOptions({
        rpID, userVerification: 'required', allowCredentials: [{ id: factor.credential.id }],
      });
    const ticket = random();
    this.#pending.set(digest(ticket), { revision, options: structuredClone(options), expires: Date.now() + 120000 });
    return Response.json({ ticket, options }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  revoke() {
    this.db.prepare('UPDATE staff_accounts SET revision=revision+1 WHERE username=?').run(this.username);
    this.db.prepare('DELETE FROM staff_sessions WHERE username=?').run(this.username);
    this.#pending.clear();
    this.#grant = null;
  }

  async finish({ ticket, proof, recovery }) {
    const key = digest(String(ticket));
    const pending = this.#pending.get(key);
    if (!pending) deny();
    this.#pending.delete(key); // One try per password in this isolated process.
    const { revision, options, expires } = pending;
    this.current(revision);
    if (expires <= Date.now()) deny();
    if (recovery !== undefined) {
      if (!this.#recovery || typeof recovery !== 'string' ||
          !timingSafeEqual(Buffer.from(this.#recovery), Buffer.from(digest(recovery)))) deny();
      this.revoke();
      this.#factor = this.#recovery = null;
      const grant = random();
      this.#grant = { hash: digest(grant), revision: this.current(), expires: Date.now() + 120000 };
      return Response.json({ grant }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    const factor = this.#factor;
    if (this.kind === 'totp') {
      factor.last = verifyCode(factor.seed, proof, factor.last);
    } else {
      if (proof?.id !== factor.credential.id ||
          (proof.response?.userHandle != null && proof.response.userHandle !== factor.handle)) deny();
      const result = await verifyWeb('verifyAuthenticationResponse', proof, options, factor.credential);
      this.current(revision);
      if (expires <= Date.now()) deny();
      factor.credential.counter = result.authenticationInfo.newCounter;
    }
    const token = random();
    const insert = this.db.prepare(`INSERT INTO staff_sessions
      SELECT ?, username, revision, ? FROM staff_accounts
      WHERE username=? AND revision=? AND disabled=0 AND password_verifier<>''`);
    if (insert.run(digest(token), Date.now() + 3600000, this.username, revision).changes !== 1) deny();
    this.db.prepare('INSERT OR REPLACE INTO staff_login_history VALUES(?,?)').run(this.username, Date.now());
    return Response.json({ ok: true }, { headers: {
      'Cache-Control': 'private, no-store',
      'Set-Cookie': `__Host-sht_staff=${token}; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict`,
    } });
  }
}
