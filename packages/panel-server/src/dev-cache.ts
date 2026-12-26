import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** The process that holds Next.js's dev lock file, when it still runs. */
function runningDevServer(devDir: string): number | undefined {
  try {
    const { pid } = JSON.parse(readFileSync(join(devDir, 'lock'), 'utf8')) as { pid?: unknown };
    if (typeof pid !== 'number' || pid <= 0) return undefined;
    process.kill(pid, 0); // Sends nothing: it only throws when there is no such process.
    return pid;
  } catch (error) {
    // EPERM: the process runs under another user. Anything else: no lock, or a dead process.
    return (error as NodeJS.ErrnoException).code === 'EPERM' ? 0 : undefined;
  }
}

/**
 * Removes the Turbopack cache that an earlier run of the dev server left behind. After a restart on
 * changed code, Next.js 16.4 can reload every open page in a loop when it restores that cache
 * (github.com/vercel/next.js/issues/100267). Remove this only with a Next.js version that fixes that.
 *
 * The cache stays on while the server runs (never `turbopackFileSystemCacheForDev: false`): without
 * it Turbopack cannot move its data out of memory, and a dev server keeps more than twice as much.
 *
 * Call it before `next()`, in development only. It never stops the start: a failure is a warning.
 */
export function clearDevCache(
  appDir: string,
  warn: (message: string) => void = console.warn,
): void {
  const devDir = join(appDir, '.next', 'dev');
  const cache = join(devDir, 'cache', 'turbopack');
  const byHand = `If pages keep reloading, stop the server, delete ${cache} and start it again.`;
  if (runningDevServer(devDir) !== undefined) {
    warn(`The old build cache stays: another dev server seems to use it. ${byHand}`);
    return;
  }
  try {
    rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    warn(`The old build cache could not be deleted (${(error as Error).message}). ${byHand}`);
  }
}
