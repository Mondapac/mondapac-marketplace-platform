// `pnpm dev:worker`: build the shared kernel and the API once, then run the built API as the
// worker role (APP_ROLE=worker, P 8). No watcher: `nest start --watch` deletes dist on every
// build, so a second watcher beside `pnpm dev` would race it. Restart this after a code change.
// Plain Node, so the environment variable works the same in pnpm on Windows, macOS and Linux.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// `node scripts/dev-worker.mjs photo-worker` (`pnpm dev:photo-worker`) runs the photo studio worker.
//
// While a loader fills the database (scripts/dev-local.bat ops and pilot) the API runs this way too,
// from one build that both roles share: `node scripts/dev-worker.mjs api` builds and runs the API, and
// `node scripts/dev-worker.mjs worker --built` waits for that API and runs the same build. With
// `pnpm dev` the worker's build rewrites the shared packages, the API's watcher restarts the API, and
// a loader in the middle of its work finds port 3000 closed (pilot build, 22 Dec 2026).
const role = ['api', 'photo-worker'].includes(process.argv[2]) ? process.argv[2] : 'worker';
const built = process.argv.includes('--built');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const options = { stdio: 'inherit', shell: process.platform === 'win32' };

/** Waits until the API of the window beside this one answers: its build is then complete. */
async function apiAnswers() {
  const url = process.env.API_HEALTH_URL ?? 'http://localhost:3000/health';
  const seconds = 1800;
  console.log(`Waiting for the API (${url}); it builds first, which takes a few minutes.`);
  for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline;) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 2000));
  }
  console.error(`The API did not answer within ${seconds} s: look at the "MondaPac API" window.`);
  process.exit(1);
}

// The local Market copy follows the committed file (scripts/refresh-local-market.mjs).
const refresh = spawnSync(
  process.execPath,
  [fileURLToPath(new URL('./refresh-local-market.mjs', import.meta.url))],
  {
    stdio: 'inherit',
  },
);
if (refresh.error) console.warn(`!! Local Market files not checked: ${refresh.error.message}`);

if (built) await apiAnswers();
const packages = [
  '@mondapac/shared-kernel',
  '@mondapac/platform-import',
  '@mondapac/translation-kit',
  '@mondapac/api',
];
for (const filter of built ? [] : packages) {
  const build = spawnSync(pnpm, ['--filter', filter, 'build'], options);
  if (build.status !== 0) process.exit(build.status ?? 1);
}

// The large heap ceiling dev-local.bat sets is for the build above (the type-check). The running
// worker does not need it, and on an 8 GB machine a 6 GB ceiling lets its heap grow, the likely
// cause of the paging under which every transaction timed out (Prisma P2028, BUG-019): drop it.
const nodeOptions = (process.env.NODE_OPTIONS ?? '')
  .split(/\s+/)
  .filter((flag) => flag !== '' && !flag.startsWith('--max-old-space-size='))
  .join(' ');
// apps/api is the folder `pnpm dev` runs the API in: a relative OBJECT_STORE_DIR must name the same
// folder for every role, or the worker looks for the uploaded photos in another place.
const worker = spawn(process.execPath, ['dist/main'], {
  stdio: 'inherit',
  cwd: fileURLToPath(new URL('../apps/api/', import.meta.url)),
  env: { ...process.env, APP_ROLE: role, NODE_OPTIONS: nodeOptions },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => worker.kill(signal));
worker.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
