// `pnpm dev:worker`: build the shared kernel and the API once, then run the built API as the
// worker role (APP_ROLE=worker, P 8). No watcher: `nest start --watch` deletes dist on every
// build, so a second watcher beside `pnpm dev` would race it. Restart this after a code change.
// Plain Node, so the environment variable works the same in pnpm on Windows, macOS and Linux.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// `node scripts/dev-worker.mjs photo-worker` (`pnpm dev:photo-worker`) runs the photo studio worker.
const role = process.argv[2] === 'photo-worker' ? 'photo-worker' : 'worker';
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const options = { stdio: 'inherit', shell: process.platform === 'win32' };

// The local Market copy follows the committed file (scripts/refresh-local-market.mjs).
const refresh = spawnSync(
  process.execPath,
  [fileURLToPath(new URL('./refresh-local-market.mjs', import.meta.url))],
  {
    stdio: 'inherit',
  },
);
if (refresh.error) console.warn(`!! Local Market files not checked: ${refresh.error.message}`);

for (const filter of [
  '@mondapac/shared-kernel',
  '@mondapac/platform-import',
  '@mondapac/translation-kit',
  '@mondapac/api',
]) {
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
const worker = spawn(process.execPath, ['apps/api/dist/main'], {
  stdio: 'inherit',
  env: { ...process.env, APP_ROLE: role, NODE_OPTIONS: nodeOptions },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => worker.kill(signal));
worker.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
