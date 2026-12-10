import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCpuCutoutEngine, type LocalCpuCutoutOptions } from './local-cpu-cutout';

const dir = mkdtempSync(join(tmpdir(), 'cutout-spec-'));
const weights = join(dir, 'model.onnx');
writeFileSync(weights, 'fake weights');
const sha = createHash('sha256').update('fake weights').digest('hex');

/** A child that answers a centred square mask (a fake model), or misbehaves by `mode`. */
const childFile = join(dir, 'child.js');
writeFileSync(
  childFile,
  `
const mode = process.env.FAKE_MODE || process.argv[2] || 'ok';
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const input = Buffer.concat(chunks);
  const w = input.readUInt32LE(4), h = input.readUInt32LE(8);
  if (mode === 'hang') return setInterval(() => {}, 1000);
  if (mode === 'fail') { process.stderr.write('code:cutout.unavailable\\n'); process.exit(1); }
  if (mode === 'weird') { process.stderr.write('code:secret-path\\n'); process.exit(1); }
  if (mode === 'oom') process.kill(process.pid, 'SIGKILL');
  if (mode === 'short') { process.stdout.write(Buffer.alloc(3)); return; }
  const out = Buffer.alloc(8 + w * h);
  out.writeUInt32LE(w, 0); out.writeUInt32LE(h, 4);
  for (let y = h / 4; y < (3 * h) / 4; y++) for (let x = w / 4; x < (3 * w) / 4; x++) out[8 + y * w + x] = 255;
  process.stdout.write(out);
});
`,
);

const engine = (mode: string, extra: Partial<LocalCpuCutoutOptions> = {}) =>
  new LocalCpuCutoutEngine({
    modelPath: weights,
    modelSha256: sha,
    memoryNeedBytes: 1024,
    timeoutMs: 5_000,
    child: { command: process.execPath, args: [childFile, mode] },
    availableMemoryBytes: () => 10 ** 9,
    ...extra,
  });
const rgb = new Uint8Array(8 * 8 * 3);

describe('LocalCpuCutoutEngine', () => {
  it('answers the mask of the child', async () => {
    const answer = await engine('ok').cutout(rgb, 8, 8);
    expect(answer.ok).toBe(true);
    if (answer.ok) {
      expect(answer.value.width).toBe(8);
      expect(answer.value.data[4 * 8 + 4]).toBe(255);
      expect(answer.value.data[0]).toBe(0);
    }
  });

  it('refuses weights whose hash is not the pinned one', async () => {
    const answer = await engine('ok', { modelSha256: 'a'.repeat(64) }).cutout(rgb, 8, 8);
    expect(answer).toEqual({ ok: false, error: { code: 'cutout.unavailable' } });
  });

  it('does not start when the container has too little memory', async () => {
    const answer = await engine('ok', { availableMemoryBytes: () => 10 }).cutout(rgb, 8, 8);
    expect(answer).toEqual({ ok: false, error: { code: 'cutout.out-of-memory' } });
  });

  it('kills a child that runs past the time limit and waits for it to end', async () => {
    const started = Date.now();
    const answer = await engine('hang', { timeoutMs: 300 }).cutout(rgb, 8, 8);
    expect(answer).toEqual({ ok: false, error: { code: 'cutout.timeout' } });
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('kills the child on abort', async () => {
    const controller = new AbortController();
    const pending = engine('hang').cutout(rgb, 8, 8, controller.signal);
    setTimeout(() => controller.abort(), 200);
    expect(await pending).toEqual({ ok: false, error: { code: 'cutout.timeout' } });
  });

  it('does not start the child when the abort came while the weights were checked', async () => {
    const controller = new AbortController();
    const probe = join(dir, 'started.txt');
    const marker = join(dir, 'marker.js');
    writeFileSync(marker, `require('fs').writeFileSync(${JSON.stringify(probe)}, 'started');`);
    const e = engine('ok', { child: { command: process.execPath, args: [marker] } });
    const pending = e.cutout(rgb, 8, 8, controller.signal);
    // One turn of the loop: the run has begun and is reading the weights (file I/O is pending).
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: { code: 'cutout.timeout' } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(existsSync(probe)).toBe(false);
  });

  it('reports a child that was killed as out of memory', async () => {
    expect(await engine('oom').cutout(rgb, 8, 8)).toEqual({
      ok: false,
      error: { code: 'cutout.out-of-memory' },
    });
  });

  it('passes on a known child code and hides an unknown one', async () => {
    expect(await engine('fail').cutout(rgb, 8, 8)).toEqual({
      ok: false,
      error: { code: 'cutout.unavailable' },
    });
    expect(await engine('weird').cutout(rgb, 8, 8)).toEqual({
      ok: false,
      error: { code: 'cutout.failed' },
    });
  });

  it('refuses a wrong-sized answer', async () => {
    expect(await engine('short').cutout(rgb, 8, 8)).toEqual({
      ok: false,
      error: { code: 'cutout.failed' },
    });
  });

  it('runs one photo at a time', async () => {
    const e = engine('ok');
    const order: number[] = [];
    await Promise.all([
      e.cutout(rgb, 8, 8).then(() => order.push(1)),
      e.cutout(rgb, 8, 8).then(() => order.push(2)),
    ]);
    expect(order).toEqual([1, 2]);
  });

  it('gives the child no secrets', async () => {
    process.env['DATABASE_URL'] = 'postgres://secret';
    const probe = join(dir, 'probe.js');
    writeFileSync(
      probe,
      `process.stdin.resume(); process.stdin.on('end', () => { process.stderr.write(process.env.DATABASE_URL ? 'code:cutout.failed' : 'code:cutout.unavailable'); process.exit(1); });`,
    );
    const answer = await engine('ok', {
      child: { command: process.execPath, args: [probe] },
    }).cutout(rgb, 8, 8);
    delete process.env['DATABASE_URL'];
    expect(answer).toEqual({ ok: false, error: { code: 'cutout.unavailable' } });
  });
});
