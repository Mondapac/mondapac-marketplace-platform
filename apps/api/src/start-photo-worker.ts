import type { INestApplicationContext } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { databaseAccepted } from './check-database-role';
import { stripeModeAccepted } from './check-stripe-mode';
import type { AppConfig } from './platform/config/app-config';
import { DatabaseProbe } from './platform/persistence/database-probe';
import {
  boundPlaceholders,
  placeholdersAccepted,
} from './platform/placeholders/bound-placeholders';
import { PhotoWorkerRuntime } from './platform/worker/photo-worker-runtime';
import type { StartOptions } from './start-api';

/** A started photo worker: its application context and runtime, and the way to stop both. */
export interface StartedPhotoWorker {
  readonly context: INestApplicationContext;
  readonly runtime: PhotoWorkerRuntime;
  /** Stops the runtime (no new run; up to 30 s for the photo in flight), then closes the graph. */
  stop(): Promise<void>;
}

/**
 * The `photo-worker` role (photo studio phase 1b): the same module graph and the same start-up
 * self-checks as the `worker`, built as an application context with no HTTP listener, then
 * `PhotoWorkerRuntime`: the photo studio jobs and nothing else (no relay, no scheduler). Returns
 * `undefined`, with the context closed, when a self-check refuses.
 */
export async function startPhotoWorker(
  config: AppConfig,
  options: StartOptions = {},
): Promise<StartedPhotoWorker | undefined> {
  const context = await NestFactory.createApplicationContext(
    AppModule.register({ config, logDestination: options.logDestination }),
    { bufferLogs: true },
  );
  const logger = context.get(Logger);
  context.useLogger(logger);

  if (
    !placeholdersAccepted(boundPlaceholders(context.get(ModulesContainer)), config, logger) ||
    !(await databaseAccepted(context.get(DatabaseProbe), logger, 'application')) ||
    !(await stripeModeAccepted(context.get(DatabaseProbe), config, logger))
  ) {
    await context.close();
    return undefined;
  }

  const runtime = context.get(PhotoWorkerRuntime);
  runtime.start();
  let stopping: Promise<void> | undefined;
  return {
    context,
    runtime,
    stop: () =>
      (stopping ??= (async () => {
        await runtime.stop();
        await context.close();
      })()),
  };
}
