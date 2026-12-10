#!/usr/bin/env node
/**
 * Photo studio phase 2e: runs the real studio pipeline with the real `local-cpu` cutout engine
 * over a folder of photos and records, per photo, the wall time, the peak memory of the cutout
 * child, the mask coverage and the step log. Writes results.json, results.csv and a small card
 * image (before | after) per photo for the human check. Needs `pnpm build` first and
 * `onnxruntime-node` resolvable from apps/api (staging image, see docs/design/data/catalog.md).
 *
 *   node scripts/photo-cutout-eval.mjs --photos DIR --out DIR --model FILE.onnx [--limit N] [--sha256 HEX]
 *
 * Not part of the product and never run in CI: it reads photos and weights from disk only.
 */
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '../dist/platform/images');
const { LocalCpuCutoutEngine } = await import(join(dist, 'local-cpu-cutout.js'));
const { runStudio } = await import(join(dist, 'studio-pipeline.js'));

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]]);
    return pairs;
  }, []),
);
const photosDir = resolve(args.photos ?? '');
const outDir = resolve(args.out ?? '');
const modelPath = resolve(args.model ?? '');
const limit = Number(args.limit ?? 100000);
if (!args.photos || !args.out || !args.model) {
  console.error('usage: --photos DIR --out DIR --model FILE.onnx [--limit N]');
  process.exit(2);
}
mkdirSync(join(outDir, 'cards'), { recursive: true });

const sha = await new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(modelPath)
    .on('data', (c) => hash.update(c))
    .on('error', fail)
    .on('end', () => done(hash.digest('hex')));
});
if (args.sha256 && args.sha256.toLowerCase() !== sha) {
  console.error(`weights hash ${sha} does not match --sha256 ${args.sha256}`);
  process.exit(3);
}
const engine = new LocalCpuCutoutEngine({
  modelPath,
  modelSha256: sha,
  memoryNeedBytes: Number(args['memory-need'] ?? 6 * 1024 ** 3),
  timeoutMs: Number(args.timeout ?? 180_000),
  child: { command: process.execPath, args: [join(dist, 'cutout-child.js')] },
});

/** Peak resident memory (kB, VmHWM) of any running cutout child, sampled while a photo runs. */
function childPeakKb() {
  let peak = 0;
  try {
    for (const pid of execFileSync('pgrep', ['-f', 'cutout-child.js'])
      .toString()
      .split('\n')
      .filter(Boolean)) {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const hwm = /VmHWM:\s+(\d+)/.exec(status);
      if (hwm) peak = Math.max(peak, Number(hwm[1]));
    }
  } catch {
    /* no child at this moment */
  }
  return peak;
}

const files = readdirSync(photosDir)
  .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
  .sort()
  .slice(0, limit);
const params = { backgroundHex: '#fdfdfd', fillPercent: 85, retouchStrength: 50 };
const rows = [];
for (const file of files) {
  const source = readFileSync(join(photosDir, file));
  // The server's own master: re-encoded JPEG, at most 2048 px (what the panels send).
  const master = await sharp(source)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
  const meta = await sharp(master).metadata();
  let peakKb = 0;
  const sampler = setInterval(() => (peakKb = Math.max(peakKb, childPeakKb())), 250);
  const started = performance.now();
  const result = await runStudio(master, params, engine);
  const ms = Math.round(performance.now() - started);
  clearInterval(sampler);
  const row = {
    file,
    width: meta.width,
    height: meta.height,
    totalMs: ms,
    peakChildMb: Math.round(peakKb / 1024),
  };
  if (result.ok) {
    const steps = Object.fromEntries(result.value.steps.map((s) => [s.step, s]));
    row.cutout = steps.cutout?.outcome ?? '';
    row.cutoutMs = steps.cutout?.ms ?? 0;
    row.cutoutOk = row.cutout.startsWith('ok:');
    const card = result.value.renditions.find((r) => r.size === 'card' && r.format === 'jpeg');
    const before = await sharp(master)
      .resize(480, 480, { fit: 'contain', background: '#ffffff' })
      .jpeg({ quality: 70 })
      .toBuffer();
    await sharp({ create: { width: 960, height: 480, channels: 3, background: '#ffffff' } })
      .composite([
        { input: before, left: 0, top: 0 },
        { input: card.bytes, left: 480, top: 0 },
      ])
      .webp({ quality: 60 })
      .toFile(join(outDir, 'cards', `${basename(file, extname(file))}.webp`));
  } else {
    row.cutout = `failed:${result.error.code}`;
    row.cutoutOk = false;
  }
  rows.push(row);
  console.log(
    `${file}\t${row.width}x${row.height}\t${ms} ms\t${row.peakChildMb} MB\t${row.cutout}`,
  );
}
const times = rows
  .filter((r) => r.cutoutOk)
  .map((r) => r.cutoutMs)
  .sort((a, b) => a - b);
const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))] ?? null;
const summary = {
  model: basename(modelPath),
  sha256: sha,
  cpus: cpus().length,
  totalMemGb: Math.round(totalmem() / 1024 ** 3),
  photos: rows.length,
  cutoutOk: times.length,
  medianMs: pct(50),
  p95Ms: pct(95),
  maxMs: times.at(-1) ?? null,
  maxPeakChildMb: Math.max(0, ...rows.map((r) => r.peakChildMb)),
};
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ summary, rows }, null, 1));
writeFileSync(
  join(outDir, 'results.csv'),
  [
    'file,width,height,totalMs,cutoutMs,peakChildMb,cutout',
    ...rows.map((r) =>
      [r.file, r.width, r.height, r.totalMs, r.cutoutMs ?? '', r.peakChildMb, `"${r.cutout}"`].join(
        ',',
      ),
    ),
  ].join('\n'),
);
console.log(JSON.stringify(summary));
