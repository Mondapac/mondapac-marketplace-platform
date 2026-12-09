import { Module } from '@nestjs/common';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { OUTBOX_RELAY, type OutboxRelay } from '../events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../events/event-delivery';
import { Scheduler } from '../scheduler/scheduler';
import { ID_GENERATOR } from '../ids/ids.module';
import { APP_CONFIG } from '../config/config.module';
import { MarketRegistry } from '../market-config/market-registry';
import { MarketContextFactory } from '../market-context/market-context.factory';
import { JobRegistry } from '../scheduler/job-registry';
import type { AppConfig } from '../config/app-config';
import { PhotoWorkerRuntime } from './photo-worker-runtime';
import { WorkerRuntime } from './worker-runtime';

/**
 * The worker runtime (platform persistence design, "P", 8). Part of the one module graph both
 * roles build; only the `worker` role's start function calls `WorkerRuntime.start()`.
 */
@Module({
  providers: [
    {
      provide: WorkerRuntime,
      inject: [OUTBOX_RELAY, Scheduler, EVENT_DISPATCHER],
      useFactory: (relay: OutboxRelay, scheduler: Scheduler, dispatcher: EventDispatcher) =>
        new WorkerRuntime(relay, scheduler, dispatcher),
    },
    {
      // The photo worker (photo studio phase 1b): part of the one graph, started only by the
      // `photo-worker` role's start function.
      provide: PhotoWorkerRuntime,
      inject: [JobRegistry, MarketRegistry, MarketContextFactory, ID_GENERATOR, APP_CONFIG],
      useFactory: (
        registry: JobRegistry,
        markets: MarketRegistry,
        contexts: MarketContextFactory,
        ids: IdGenerator,
        config: AppConfig,
      ) => new PhotoWorkerRuntime(registry, markets, contexts, ids, config.photoWorker.concurrency),
    },
  ],
  exports: [WorkerRuntime, PhotoWorkerRuntime],
})
export class WorkerModule {}
