// Each block gets a new verifier process. Playwright runs in a separate child
// so the driver's heap, browser and virtual authenticator don't inflate server RSS.
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { lab, clock, virtualDevice } from './lab.mjs';

const script = fileURLToPath(import.meta.url);
const kinds = ['password', 'totp', 'passkey'];
const rounds = 10;
const round = n => Number(n.toFixed(3));

async function separateDevice() {
  const child = fork(script, ['device']);
  async function rpc(method, options) {
    const reply = once(child, 'message');
    child.send({ method, options });
    const [result] = await reply;
    if (result.error) throw Error(result.error);
    return result.value;
  }
  return {
    register: options => rpc('register', options),
    sign: options => rpc('sign', options),
    close: () => rpc('close'),
  };
}

async function timed(action) {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const result = await action();
  const { user, system } = process.cpuUsage(cpu);
  return { result, ms: performance.now() - start, cpu: (user + system) / 1000 };
}

async function block(kind) {
  const fixture = await lab(kind, separateDevice);
  const time = clock();
  try {
    if (fixture.factors) await fixture.enroll();
    const samples = [];
    for (let i = -2; i < rounds; i++) {
      time.tick();
      const before = { ...fixture.calls };
      const t = performance.now();
      const first = await timed(() => fixture.start());
      let second;
      if (fixture.factors) {
        assert.equal(first.result.status, 202);
        assert.ok(!first.result.cookie);
        const { options, ticket } = first.result.data;
        const proof = await fixture.proof(options);
        second = await timed(() => fixture.finish({ ticket, proof }));
      }
      const total = performance.now() - t;
      const response = (second ?? first).result;
      assert.equal(response.status, 200);
      assert.ok(response.cookie);
      const requests = Object.fromEntries(Object.keys(before).map(k => [k, fixture.calls[k] - before[k]]));
      const legs = second ? 2 : 1;
      assert.deepEqual(requests, { public: legs, api: legs, hash: 1 });
      if (i >= 0) samples.push({
        wallMs: round(total), serverMs: round(first.ms + (second?.ms ?? 0)),
        finishMs: round(second?.ms ?? 0), cpuMs: round(first.cpu + (second?.cpu ?? 0)),
      });
    }
    const peakMiB = round(process.resourceUsage().maxRSS / 1024);
    return { kind, peakMiB, callsPerLogin: Object.fromEntries(
      Object.entries(fixture.calls).map(([k, n]) => [k, n / (rounds + 2)])), samples };
  } finally { time.restore(); await fixture.close(); }
}

function summarize(blocks, kind) {
  const relevant = blocks.filter(b => b.kind === kind);
  const samples = relevant.flatMap(b => b.samples);
  const quantile = (key, probability) => {
    const sorted = samples.map(s => s[key]).sort((a, b) => a - b);
    return sorted[Math.ceil(probability * sorted.length) - 1];
  };
  return {
    kind, n: samples.length, meanCpuMs: round(samples.reduce((sum, s) => sum + s.cpuMs, 0) / samples.length),
    medianServerMs: quantile('serverMs', .5), p95ServerMs: quantile('serverMs', .95),
    medianWallMs: quantile('wallMs', .5), p95WallMs: quantile('wallMs', .95),
    medianFinishMs: quantile('finishMs', .5), p95FinishMs: quantile('finishMs', .95),
    maxPeakMiB: Math.max(...relevant.map(b => b.peakMiB)), ...relevant[0].callsPerLogin,
  };
}

const mode = process.argv[2];
if (mode === 'device') {
  const device = await virtualDevice();
  process.on('message', async ({ method, options }) => {
    try { process.send({ value: await device[method](options) }); }
    catch (error) { process.send({ error: error.message }); }
    finally { if (method === 'close') process.disconnect(); }
  });
} else if (kinds.includes(mode)) {
  console.log(JSON.stringify(await block(mode)));
} else {
  const blocks = [];
  for (let i = 0; i < kinds.length; i++) {
    for (const kind of [...kinds.slice(i), ...kinds.slice(0, i)]) {
      blocks.push(JSON.parse(execFileSync(process.execPath, [script, kind], { encoding: 'utf8', timeout: 90000 })));
    }
  }
  console.log(JSON.stringify({
    node: process.version, platform: process.platform, arch: process.arch, warmupsPerBlock: 2,
    summary: kinds.map(k => summarize(blocks, k)), blocks,
  }, null, 2));
}
