import { Global, Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { MODEL_MAP } from '../../generated/model-map';
import { AuditActionCatalogue } from '../audit/audit-action-catalogue';
import { AUDIT_CHAIN_STORE, type AuditChainStore } from '../audit/audit-chain-store';
import { AUDIT_CHECK_STORE, type AuditCheckStore } from '../audit/audit-check-store';
import { AUDIT_CHECK_CONSUMERS, AUDIT_CHECKS, type AuditChecks } from '../audit/audit-checks';
import { AUDIT_FINDING_EVENTS, type AuditFindingEvents } from '../audit/audit-finding-events';
import { AUDIT_TRAIL_READER, type AuditTrailReader } from '../audit/audit-trail-reader';
import {
  SUBJECT_ACTIVITY_CONSUMERS,
  SUBJECT_ACTIVITY_READER,
  type SubjectActivityReader,
} from '../audit/subject-activity-reader';
import { createAuditLogReader } from './audit/prisma-audit-log-reader';
import {
  AUDIT_LOG_CONSUMERS,
  AUDIT_LOG_READER,
  type AuditLogReader,
} from '../audit/audit-log-reader';
import { createSubjectActivityReader } from './audit/prisma-subject-activity-reader';
import { AUDIT_WRITER, type AuditWriter } from '../audit/audit-writer';
import { CLOCK } from '../clock/clock.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { EVENT_BUS, OUTBOX_RELAY, type EventBus } from '../events/event-bus';
import { EventCatalogue } from '../events/event-catalogue';
import { EVENT_DISPATCHER } from '../events/event-delivery';
import { SubscriptionRegistry } from '../events/event-subscriptions';
import {
  OUTBOX_WRITER,
  PERMISSION_KEY_LOOKUP,
  type OutboxWriter,
  type PermissionKeyLookup,
} from '../events/outbox-writer';
import { ID_GENERATOR } from '../ids/ids.module';
import { MarketRegistry } from '../market-config/market-registry';
import { MarketContextFactory } from '../market-context/market-context.factory';
import { POSTGRES_RATE_LIMIT_COUNTERS } from '../rate-limit/rate-limit-counters';
import { JOB_LOCK } from '../scheduler/job-lock';
import {
  SECURITY_EVENT_STORE,
  type SecurityEventStore,
} from '../security-events/security-event-retention';
import { SECURITY_EVENTS, type SecurityEvents } from '../security-events/security-events';
import {
  SECURITY_EVENT_FEED,
  type SecurityEventFeed,
} from '../security-events/security-event-feed';
import { SUBJECT_KEY_STORE, type SubjectKeyStore } from '../subject-keys/subject-key-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { AI_USAGE_STORE, type AiUsageStore } from '../ai/usage/ai-usage-store';
import { AdvisoryJobLock } from './advisory-job-lock';
import { PrismaAiUsageStore } from './ai-usage/prisma-ai-usage-store';
import { AI_EVALUATION_STORE, type AiEvaluationStore } from '../ai/evaluations/evaluation-store';
import { PrismaAiEvaluationStore } from './ai-evaluations/prisma-ai-evaluation-store';
import { CONNECTION_STORE, type ConnectionStore } from '../connections/connection-store';
import { PrismaConnectionStore } from './connections/prisma-connection-store';
import { PrismaServiceAreaStore } from './service-areas/prisma-service-area-store';
import { PrismaServiceAreaReader } from './service-areas/prisma-service-area-reader';
import { ServiceAreaDirectory } from '../market-config/service-area-directory';
import { configuredFleetsByArea } from '../market-config/service-area-fleets';
import { SERVICE_AREA_READER, type ServiceAreaReader } from '../market-config/service-area-reader';
import { SERVICE_AREA_STORE, type ServiceAreaStore } from '../market-config/service-area-store';
import { PrismaAuditChainStore } from './audit/prisma-audit-chain-store';
import { PrismaAuditChecks } from './audit/prisma-audit-checks';
import { PrismaAuditCheckStore } from './audit/prisma-audit-check-store';
import { createAuditTrailReader } from './audit/prisma-audit-trail-reader';
import { createAuditWriter } from './audit/prisma-audit-writer';
import { PrismaSecurityEventFeed } from './audit/prisma-security-event-feed';
import { PrismaSecurityEventStore } from './audit/prisma-security-event-store';
import { createAuditFindingEvents, createSecurityEvents } from './audit/prisma-security-events';
import { DatabaseProbe } from './database-probe';
import { createGuardedClient, GUARDED_CLIENT, type GuardedClient } from './guarded-client';
import type { ModelMap } from './model-map';
import { InProcessEventBus } from './outbox/in-process-event-bus';
import { PrismaEventDispatcher } from './outbox/prisma-event-dispatcher';
import { PrismaOutboxRelay } from './outbox/prisma-outbox-relay';
import { PrismaOutboxWriterFactory } from './outbox/prisma-outbox-writer';
import { PrismaRoot } from './prisma-root';
import { parseSql } from './raw-reads/pg-parser';
import { BIND_RAW_READ, RAW_READ_BASE, type RawReadBinder } from './raw-reads/prisma-raw-read-port';
import { createRawReadPort } from './raw-reads/create-raw-read-port';
import { RAW_READ_PORT, type RawReadPort } from './raw-reads/raw-read-port';
import { RAW_READ_STATEMENTS } from './raw-reads/statements';
import { PostgresRateLimitCounters } from './postgres-rate-limit-counters';
import { PrismaService } from './prisma.service';
import { PrismaSubjectKeyStore } from './prisma-subject-key-store';
import { PrismaUnitOfWork } from './prisma-unit-of-work';

/** The generated map, checked against the shape the guard reads. */
const modelMap: ModelMap = MODEL_MAP;

/**
 * Persistence (platform persistence design, "P", 3.3, 5 to 7). Exports the guarded door for
 * modules (`PrismaService`), the `UnitOfWork` port, `DatabaseProbe`, and the implementations
 * of the event, scheduler and rate-limit ports (relay, bus, job lock, the PostgreSQL rate-limit
 * counters, which `RateLimitStoreModule` routes to); never the base client
 * (`PrismaRoot`) or the guarded client, so Nest cannot inject them elsewhere. The outbox writer
 * factory is not a provider at all: a module reaches only its own writer, through
 * {@link PersistenceModule.outboxWriterFor}. A static method, not a named export, so this file
 * still exports only `PersistenceModule` (boundaries.spec.ts).
 */
@Global()
@Module({
  providers: [
    {
      provide: PrismaRoot,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new PrismaRoot(config),
    },
    {
      provide: GUARDED_CLIENT,
      inject: [PrismaRoot],
      useFactory: (root: PrismaRoot) => createGuardedClient(root, modelMap),
    },
    PrismaService,
    {
      provide: UNIT_OF_WORK,
      inject: [GUARDED_CLIENT],
      useFactory: (client: GuardedClient) => new PrismaUnitOfWork(client, modelMap),
    },
    {
      // The list is re-checked with the same pure parse as `pnpm boundaries` before the port
      // exists, so the application refuses to start on a statement that breaks ADR-0030
      // decisions 2 to 5, or when the parser cannot load (decision 4).
      provide: RAW_READ_BASE,
      inject: [PrismaRoot],
      useFactory: async (root: PrismaRoot): Promise<RawReadBinder> => {
        const port = await createRawReadPort(root, {
          parse: parseSql,
          list: RAW_READ_STATEMENTS,
          map: modelMap,
        });
        return { [BIND_RAW_READ]: (module) => port.forModule(module) };
      },
    },
    {
      provide: DatabaseProbe,
      inject: [PrismaRoot],
      useFactory: (root: PrismaRoot) => new DatabaseProbe(root),
    },
    {
      provide: EVENT_BUS,
      inject: [SubscriptionRegistry, CLOCK],
      useFactory: (subscriptions: SubscriptionRegistry, clock: Clock) =>
        new InProcessEventBus(subscriptions, clock),
    },
    {
      provide: EVENT_DISPATCHER,
      inject: [PrismaRoot, MarketRegistry, MarketContextFactory, SubscriptionRegistry, CLOCK],
      useFactory: (
        root: PrismaRoot,
        markets: MarketRegistry,
        contexts: MarketContextFactory,
        subscriptions: SubscriptionRegistry,
        clock: Clock,
      ) => new PrismaEventDispatcher(root, markets, contexts, subscriptions, clock),
    },
    {
      provide: OUTBOX_RELAY,
      inject: [PrismaRoot, MarketRegistry, MarketContextFactory, EVENT_BUS, CLOCK],
      useFactory: (
        root: PrismaRoot,
        markets: MarketRegistry,
        contexts: MarketContextFactory,
        bus: EventBus,
        clock: Clock,
      ) => new PrismaOutboxRelay(root, modelMap, markets, contexts, bus, clock),
    },
    {
      provide: JOB_LOCK,
      inject: [PrismaRoot],
      useFactory: (root: PrismaRoot) => new AdvisoryJobLock(root),
    },
    {
      provide: POSTGRES_RATE_LIMIT_COUNTERS,
      inject: [PrismaRoot, CLOCK],
      useFactory: (root: PrismaRoot, clock: Clock) => new PostgresRateLimitCounters(root, clock),
    },
  ],
  exports: [
    PrismaService,
    UNIT_OF_WORK,
    DatabaseProbe,
    RAW_READ_BASE,
    EVENT_BUS,
    OUTBOX_RELAY,
    EVENT_DISPATCHER,
    JOB_LOCK,
    POSTGRES_RATE_LIMIT_COUNTERS,
  ],
})
export class PersistenceModule {
  /**
   * The one line of a module's Nest module that binds its own raw read port (ADR-0030, Hassan
   * R-1): `providers: [PersistenceModule.rawReadFor('certification')]`. The port answers only
   * the statements the module owns; any other id is refused as `wrong-module` at run time. The
   * unbound port is never exported, so a module cannot inject it.
   */
  static rawReadFor(module: string): FactoryProvider<RawReadPort> {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(module)) {
      throw new Error(`"${module}" is not a module name`);
    }
    return {
      provide: RAW_READ_PORT,
      inject: [RAW_READ_BASE],
      useFactory: (base: RawReadBinder) => base[BIND_RAW_READ](module),
    };
  }

  /**
   * The one line of a module's Nest module that binds its own outbox writer (P 5.2):
   * `providers: [PersistenceModule.outboxWriterFor('identity')]`. The name is the module's
   * folder; the contracts test checks it for every module. The writer is built here from the exported door
   * (`PrismaService`) and the global catalogue, id generator and permission-key lookup, so no
   * module-to-writer factory is ever injectable: a module cannot resolve the factory or another
   * module's writer (security review of slice 1b, M1). A module never exports `OUTBOX_WRITER`.
   */
  static outboxWriterFor(module: string): FactoryProvider<OutboxWriter> {
    return {
      provide: OUTBOX_WRITER,
      inject: [PrismaService, EventCatalogue, ID_GENERATOR, PERMISSION_KEY_LOOKUP],
      useFactory: (
        prisma: PrismaService,
        catalogue: EventCatalogue,
        ids: IdGenerator,
        permissionKeys: PermissionKeyLookup,
      ) =>
        new PrismaOutboxWriterFactory(modelMap, prisma, catalogue, ids, permissionKeys).forModule(
          module,
        ),
    };
  }

  /**
   * The one line of a module's Nest module that binds its own audit writer
   * (docs/design/domain/platform-audit.md 2, 3.1): `providers: [PersistenceModule.auditWriterFor('identity')]`.
   * The owner is the module's folder, or `platform.<component>` for a platform component. As
   * with the outbox writer, no factory is injectable and a module never exports
   * `AUDIT_WRITER`. Identity slice 6b binds it into identity; the contracts test checks that
   * each binding names the folder it is declared in.
   */
  static auditWriterFor(owner: string): FactoryProvider<AuditWriter> {
    if (!/^(?:platform\.)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner) || owner === 'platform') {
      throw new Error(`"${owner}" is not a module name or "platform.<component>"`);
    }
    return {
      provide: AUDIT_WRITER,
      inject: [AuditActionCatalogue, ID_GENERATOR, CLOCK, PERMISSION_KEY_LOOKUP],
      useFactory: (
        catalogue: AuditActionCatalogue,
        ids: IdGenerator,
        clock: Clock,
        permissionKeys: PermissionKeyLookup,
      ) => createAuditWriter(owner, { catalogue, ids, clock, permissionKeys }),
    };
  }

  /**
   * The one line of a module's Nest module that binds its own security event recorder
   * (docs/design/data/platform.md 13.3): `providers:
   * [PersistenceModule.securityEventsFor('identity')]`. The owner is the module's folder; it may
   * record only the catalogue types it owns. As with the audit writer, no factory is injectable
   * and a module never exports `SECURITY_EVENTS`.
   */
  static securityEventsFor(owner: string): FactoryProvider<SecurityEvents> {
    // A module name only: a type's owner segment has no dot, so a "platform.<component>"
    // recorder could record nothing (Hassan on #514).
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner) || owner === 'platform') {
      throw new Error(`"${owner}" is not a module name`);
    }
    return {
      provide: SECURITY_EVENTS,
      inject: [ID_GENERATOR, CLOCK],
      useFactory: (ids: IdGenerator, clock: Clock) => createSecurityEvents(owner, { ids, clock }),
    };
  }

  /**
   * The retention store of the security events, bound only by `SecurityEventsModule`: not
   * exported, so no module reads or deletes events past the retention job.
   */
  static securityEventStore(): FactoryProvider<SecurityEventStore> {
    return { provide: SECURITY_EVENT_STORE, useFactory: () => new PrismaSecurityEventStore() };
  }

  /**
   * The AI Gateway's evaluation store (G4c; docs/design/domain/platform-ai.md section 10), bound
   * only by AiModule, like the usage store.
   */
  static aiEvaluationStore(): FactoryProvider<AiEvaluationStore> {
    return {
      provide: AI_EVALUATION_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaAiEvaluationStore(prisma),
    };
  }

  /**
   * The store of the keys of outside services (ADR-0080), bound by `ConnectionsModule`, whose snapshot
   * reads it, and by `settings`, whose use cases own the Connections page.
   */
  static connectionStore(): FactoryProvider<ConnectionStore> {
    return {
      provide: CONNECTION_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaConnectionStore(prisma),
    };
  }

  /**
   * The ServiceArea store (ADR-0060), bound by `sellers`, whose use cases own the admin Service
   * areas page and the seed.
   */
  static serviceAreaStore(): FactoryProvider<ServiceAreaStore> {
    return {
      provide: SERVICE_AREA_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaServiceAreaStore(prisma),
    };
  }

  /**
   * The ServiceArea reader every module asks (ADR-0060 decision 2), bound by `MarketConfigModule`:
   * the store in the caller's unit, lanes from the configuration directory, and the fleets of each
   * area from configuration until the Market's fleet seed ran (phase 5).
   */
  static serviceAreaReader(): FactoryProvider<ServiceAreaReader> {
    return {
      provide: SERVICE_AREA_READER,
      inject: [PrismaService, UNIT_OF_WORK, ServiceAreaDirectory, MarketRegistry],
      useFactory: (
        prisma: PrismaService,
        unitOfWork: UnitOfWork,
        config: ServiceAreaDirectory,
        markets: MarketRegistry,
      ) =>
        new PrismaServiceAreaReader(
          new PrismaServiceAreaStore(prisma),
          unitOfWork,
          (marketId) => config.crossAreaSelling(marketId),
          (marketId) => configuredFleetsByArea(markets.get(marketId)),
        ),
    };
  }

  /**
   * The AI Gateway's usage and budget store (docs/design/domain/platform-ai.md section 10), bound
   * only by `AiModule`: not exported, so no module reads or changes the AI budget.
   */
  static aiUsageStore(): FactoryProvider<AiUsageStore> {
    return {
      provide: AI_USAGE_STORE,
      inject: [PrismaService, ID_GENERATOR],
      useFactory: (prisma: PrismaService, ids: IdGenerator) => new PrismaAiUsageStore(prisma, ids),
    };
  }

  /**
   * The read side of the security events for the SOC rules (docs/design/data/security.md 3):
   * `providers: [PersistenceModule.securityEventFeedFor('security')]`. Only the `security`
   * module may bind it; any other owner fails at boot, so no other module reads events.
   */
  static securityEventFeedFor(owner: string): FactoryProvider<SecurityEventFeed> {
    if (owner !== 'security') {
      throw new Error(`"${owner}" may not read security events`);
    }
    return { provide: SECURITY_EVENT_FEED, useFactory: () => new PrismaSecurityEventFeed() };
  }

  /**
   * A module's own audit history reader (docs/design/domain/platform-audit.md 10), bound the way
   * {@link PersistenceModule.auditWriterFor} binds the writer: `providers:
   * [PersistenceModule.auditTrailReaderFor('sellers')]`. It reads only the owner's own actions;
   * no factory is injectable and a module never exports `AUDIT_TRAIL_READER`.
   */
  static auditTrailReaderFor(owner: string): FactoryProvider<AuditTrailReader> {
    if (!/^(?:platform\.)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner) || owner === 'platform') {
      throw new Error(`"${owner}" is not a module name or "platform.<component>"`);
    }
    return {
      provide: AUDIT_TRAIL_READER,
      inject: [AuditActionCatalogue],
      useFactory: (catalogue: AuditActionCatalogue) => createAuditTrailReader(owner, catalogue),
    };
  }

  /**
   * The activity reader of one subject across modules (docs/design/domain/platform-audit.md 10),
   * bound by a consumer listed in `SUBJECT_ACTIVITY_CONSUMERS` only: `providers:
   * [PersistenceModule.subjectActivityReaderFor('sellers')]`. A module never exports the token.
   */
  static subjectActivityReaderFor(consumer: string): FactoryProvider<SubjectActivityReader> {
    if (!SUBJECT_ACTIVITY_CONSUMERS.includes(consumer)) {
      throw new Error(`"${consumer}" may not read the activity of a subject across modules`);
    }
    return {
      provide: SUBJECT_ACTIVITY_READER,
      inject: [AuditActionCatalogue, RAW_READ_BASE],
      useFactory: (catalogue: AuditActionCatalogue, raw: RawReadBinder) =>
        createSubjectActivityReader(catalogue, raw[BIND_RAW_READ]('platform')),
    };
  }

  /**
   * The reader of the whole audit of a Market (docs/design/domain/platform-audit.md 10, Q4), bound
   * by a consumer listed in `AUDIT_LOG_CONSUMERS` only: `providers:
   * [PersistenceModule.auditLogReaderFor('security')]`. A module never exports the token.
   */
  static auditLogReaderFor(consumer: string): FactoryProvider<AuditLogReader> {
    if (!AUDIT_LOG_CONSUMERS.includes(consumer)) {
      throw new Error(`"${consumer}" may not read the audit log of the Market`);
    }
    return {
      provide: AUDIT_LOG_READER,
      inject: [AuditActionCatalogue, RAW_READ_BASE],
      useFactory: (catalogue: AuditActionCatalogue, raw: RawReadBinder) =>
        createAuditLogReader(catalogue, raw[BIND_RAW_READ]('platform')),
    };
  }

  /**
   * The chain tables of the audit (docs/design/domain/platform-audit.md 7, 8), bound only by
   * `AuditModule` for the sealer and the verifier: the store is not exported, so no module
   * reads or writes the chain (PA 2). Its statements run in the caller's unit through
   * `auditTx`, like the writer's.
   */
  static auditChainStore(): FactoryProvider<AuditChainStore> {
    return { provide: AUDIT_CHAIN_STORE, useFactory: () => new PrismaAuditChainStore() };
  }

  /**
   * The results of the audit check (docs/design/data/platform.md 11.16), bound only by
   * `AuditModule` and not exported: a module sees them through `auditChecksFor`.
   */
  static auditCheckStore(): FactoryProvider<AuditCheckStore> {
    return {
      provide: AUDIT_CHECK_STORE,
      inject: [ID_GENERATOR],
      useFactory: (ids: IdGenerator) => new PrismaAuditCheckStore(ids),
    };
  }

  /**
   * The results of the audit check for a consumer listed in `AUDIT_CHECK_CONSUMERS`: it reads them
   * and may ask for a check. A module never exports the token.
   */
  static auditChecksFor(consumer: string): FactoryProvider<AuditChecks> {
    if (!AUDIT_CHECK_CONSUMERS.includes(consumer)) {
      throw new Error(`"${consumer}" may not see the checks of the audit log`);
    }
    return { provide: AUDIT_CHECKS, useFactory: () => new PrismaAuditChecks() };
  }

  /**
   * The recorder of the one security event of the platform itself, `platform.audit.finding`
   * (platform-audit.md 8.1), bound only by `AuditModule`: `securityEventsFor` stays for modules.
   */
  static auditFindingEvents(): FactoryProvider<AuditFindingEvents> {
    return {
      provide: AUDIT_FINDING_EVENTS,
      inject: [ID_GENERATOR, CLOCK],
      useFactory: (ids: IdGenerator, clock: Clock) => createAuditFindingEvents({ ids, clock }),
    };
  }

  /**
   * The key table of the SubjectKeyService (foundations 4, row 13), bound only by
   * `SubjectKeysModule`: the store is not exported, so no module can read wrapped keys past
   * the service.
   */
  static subjectKeyStore(): FactoryProvider<SubjectKeyStore> {
    return {
      provide: SUBJECT_KEY_STORE,
      inject: [PrismaService, UNIT_OF_WORK],
      useFactory: (prisma: PrismaService, unitOfWork: UnitOfWork) =>
        new PrismaSubjectKeyStore(prisma, unitOfWork),
    };
  }
}
