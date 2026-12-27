import { AiModule } from './platform/ai/ai.module';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { DestinationStream } from 'pino';
import { BINDING_MODULES, CORE_MODULES } from './modules';
import { IdentityModule } from './modules/identity';
import { SellersModule } from './modules/sellers';
import { MailBlocksModule, MailTextStoreModule } from './modules/notifications';
import { SettingsModule } from './modules/settings';
import { AuditModule } from './platform/audit/audit.module';
import { SecurityEventsModule } from './platform/security-events/security-events.module';
import { AuthzModule } from './platform/authz/authz.module';
import { ActorGuard } from './platform/call-context/actor.guard';
import { CallContextModule } from './platform/call-context/call-context.module';
import { ClockModule } from './platform/clock/clock.module';
import type { AppConfig } from './platform/config/app-config';
import { ConfigModule } from './platform/config/config.module';
import { EventsModule } from './platform/events/events.module';
import { ExtensionsModule } from './platform/extensions/extensions.module';
import { HealthModule } from './platform/health/health.module';
import { I18nModule } from './platform/i18n/i18n.module';
import { ConflictFilter } from './platform/http/conflict-filter';
import { IdsModule } from './platform/ids/ids.module';
import { LoggingModule } from './platform/logging/logging.module';
import { MailModule } from './platform/mail/mail.module';
import { SellerSignUpSwitchModule } from './platform/market-config/seller-sign-up-switch';
import { RetentionModule } from './platform/retention/retention-periods';
import { MalwareModule } from './platform/malware/malware.module';
import { StorageModule } from './platform/storage/storage.module';
import { MarketConfigModule } from './platform/market-config/market-config.module';
import { MarketContextGuard } from './platform/market-context/market-context.guard';
import { MarketContextModule } from './platform/market-context/market-context.module';
import { RateLimitGuard } from './platform/rate-limit/rate-limit.guard';
import { PersistenceModule } from './platform/persistence/persistence.module';
import { RateLimitStoreModule } from './platform/rate-limit/rate-limit-store.module';
import { SchedulerModule } from './platform/scheduler/scheduler.module';
import { ConnectionsModule } from './platform/connections/connections.module';
import { SubjectKeysModule } from './platform/subject-keys/subject-keys.module';
import { WorkerModule } from './platform/worker/worker.module';

/**
 * Every global guard of the application, in the order they run (platform-foundations 5.1).
 * MarketContextGuard is first, so a request without a valid Market reaches nothing else.
 * RateLimitGuard is second (identity design 6.3 step 1 and 6.8): the generic per-origin limit
 * runs before the actor guard and every controller, so no module code, `identity`'s included,
 * runs for a throttled request. ActorGuard is third: it attaches the request's actor (PF 5.2
 * rule 4) through identity's Authenticator (slice 2), after the origin and CSRF checks of
 * identity design 6.4. No other module declares APP_GUARD, and `main.ts` adds no
 * `useGlobalGuards`; a test asserts this list and its order.
 */
export const GLOBAL_GUARDS = [MarketContextGuard, RateLimitGuard, ActorGuard] as const;

export interface AppModuleOptions {
  /** Overrides the configuration read from `process.env` (tests). */
  readonly config?: AppConfig;
  /** Overrides where log lines are written (tests). */
  readonly logDestination?: DestinationStream;
}

/**
 * Composition root of the modular monolith (ADR-0008). Registers the platform
 * runtime and every bounded-context module. Both process roles build this same graph
 * (platform persistence design 8): the same guards, event catalogue and job registry.
 */
@Module({})
export class AppModule {
  static register(options: AppModuleOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(options.config),
        LoggingModule.forRoot(options.logDestination),
        ClockModule,
        IdsModule,
        MarketConfigModule,
        I18nModule,
        MarketContextModule,
        // The start-up check that every controller declares its route population (6.4).
        CallContextModule,
        // The gate is built with identity's AuthorisationCheck (identity slice 2).
        AuthzModule.register(IdentityModule),
        PersistenceModule,
        // The rate-limit counters: Redis for the high-traffic classes, PostgreSQL for the rest (ADR-0054).
        RateLimitStoreModule,
        SubjectKeysModule,
        ConnectionsModule,
        EventsModule,
        AuditModule,
        SecurityEventsModule,
        ExtensionsModule,
        // The mail frame reads the company line from settings' Business details (footer phase 4); the
        // texts an admin edited (ADR-0075) and the addresses that bounced come from notifications.
        MailModule.register(SettingsModule, MailTextStoreModule, MailBlocksModule),
        // Whether a Market takes new sellers, from settings' Seller sign-up switch.
        SellerSignUpSwitchModule.register(SettingsModule),
        // How long records are kept, from settings' law rules (ADR-0076).
        RetentionModule.register(SettingsModule),
        StorageModule,
        MalwareModule,
        SchedulerModule,
        // The one model entry point (ADR-0019 decision 6); no model is called unless configured.
        AiModule.register(SellersModule, SettingsModule),
        WorkerModule,
        HealthModule,
        ...CORE_MODULES,
        ...BINDING_MODULES,
      ],
      providers: [
        ...GLOBAL_GUARDS.map((guard) => ({ provide: APP_GUARD, useClass: guard })),
        // 409 for TransactionConflictError and StaleAggregateError (platform persistence 10).
        { provide: APP_FILTER, useClass: ConflictFilter },
      ],
    };
  }
}
