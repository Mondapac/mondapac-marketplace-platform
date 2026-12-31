// First, before the imports that take seconds to load: a stop signal counts from here on.
import { releaseStopSignals, stopWith } from './stop-signals';
import 'reflect-metadata';
import { loadEnvFile } from './load-env-file';
import { loadAppConfig } from './platform/config/app-config';
import { takeShopSearchToken } from './shop-search-token';
import { startApi } from './start-api';
import { startPhotoWorker } from './start-photo-worker';
import { startWorker } from './start-worker';

/**
 * The composition root (platform persistence design, "P", 8). It reads `APP_ROLE` and
 * branches once: `api` serves HTTP, `worker` runs the relay and the scheduler, `photo-worker`
 * runs the photo studio jobs; `operator` is for `operator.js` and is refused here. All build the same module graph. Only this file and `platform/worker/` read the role (P 12.2 rule 3).
 *
 * A missing or unknown `APP_ROLE` fails boot here, before either role starts (no default;
 * main.spec.ts). Both workers exit 0 after a clean stop on SIGTERM or SIGINT, also when the signal
 * arrives while they still start (`stop-signals.ts`), and 1 if the stop fails; their path never
 * calls `enableShutdownHooks`, so nothing re-raises the signal.
 */
async function bootstrap(): Promise<void> {
  loadEnvFile();
  takeShopSearchToken();
  const config = loadAppConfig(process.env);

  if (config.appRole === 'worker') {
    const worker = await startWorker(config);
    if (worker === undefined) process.exit(1);
    stopWith(() => worker.stop());
    return;
  }

  if (config.appRole === 'photo-worker') {
    const photoWorker = await startPhotoWorker(config);
    if (photoWorker === undefined) process.exit(1);
    stopWith(() => photoWorker.stop());
    return;
  }

  if (config.appRole === 'operator') {
    throw new Error('APP_ROLE=operator runs one command: node dist/operator.js <command>');
  }

  await releaseStopSignals();
  const api = await startApi(config);
  if (api === undefined) process.exit(1);
}

bootstrap().catch((error: unknown) => {
  // Startup failures (for example invalid configuration) happen before the logger exists.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
