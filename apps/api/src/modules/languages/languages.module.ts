import { Global, Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { MARKET_LANGUAGES } from '../../platform/languages/market-languages';
import { MARKET_LOCALES } from '../../platform/languages/market-locales';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { HostedMarketContexts } from '../../platform/languages/hosted-market-contexts';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import type { LanguagesDependencies } from './application/languages-dependencies';
import {
  MARKET_DEFAULT_LANGUAGE,
  type MarketDefaultLanguage,
} from './application/ports/market-default-language';
import { MARKET_LANGUAGE_REPOSITORY } from './application/ports/market-language.repository';
import { PUBLISH_GATE } from './application/ports/publish-gate';
import { AddLanguage } from './application/use-cases/add-language.use-case';
import { PublishLanguage } from './application/use-cases/publish-language.use-case';
import { ReadMarketLanguages } from './application/use-cases/read-market-languages.use-case';
import { RemoveLanguage } from './application/use-cases/remove-language.use-case';
import { TurnOffLanguage } from './application/use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from './application/use-cases/view-language-history.use-case';
import { ViewMarketLanguages } from './application/use-cases/view-market-languages.use-case';
import { LANGUAGES_FACADE } from './contracts/languages.facade';
import { LANGUAGES_PERMISSIONS } from './contracts/permissions';
import { LANGUAGES_STEP_UP_ACTIONS } from './contracts/step-up';
import { LANGUAGES_AUDIT_ACTIONS } from './domain/audit';
import { LANGUAGES_EVENTS } from './domain/events';
import { CachedMarketLocales } from './infrastructure/cached-market-locales';
import { languagesProviders } from './infrastructure/languages-providers';
import { AdminLanguagesController } from './presentation/languages.controller';
import { LanguagesFacadeImplementation } from './presentation/languages.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: LanguagesDependencies) => U;

const PORTS: readonly [keyof LanguagesDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['gate', PUBLISH_GATE],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Every languages use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as LanguagesDependencies,
      ),
  };
}

/**
 * Languages (ADR-0057): the Market's buyer languages. The supported-language registry is code; each
 * Market's added languages and their state (Draft, Published, Turned off) are rows in the
 * `languages` schema, with a version, an insert-only history, an audit row and an event per change.
 * Publishing needs a green gate (fail closed until build phase 10) and a fresh two-step code;
 * turning off needs a reason and no code. Other modules read the Market's languages through
 * {@link LANGUAGES_FACADE}; identity, which may import no module, reads the same answers through
 * the platform token {@link MARKET_LANGUAGES}, which is why this module is global (like
 * system-requests). languages imports no module. The translation store, the gate's checks and the
 * buyer-site reads follow in later build phases.
 */
@Global()
@Module({
  controllers: [AdminLanguagesController],
  providers: [
    PersistenceModule.auditWriterFor('languages'),
    PersistenceModule.outboxWriterFor('languages'),
    registerAuditActions('languages', LANGUAGES_AUDIT_ACTIONS),
    registerEvents('languages', LANGUAGES_EVENTS),
    registerPermissions('languages', LANGUAGES_PERMISSIONS),
    registerStepUpActions('languages', LANGUAGES_STEP_UP_ACTIONS),
    ...languagesProviders,
    HostedMarketContexts,
    ...[
      ViewMarketLanguages,
      ViewLanguageHistory,
      AddLanguage,
      PublishLanguage,
      TurnOffLanguage,
      RemoveLanguage,
      ReadMarketLanguages,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    {
      provide: LANGUAGES_FACADE,
      inject: [ReadMarketLanguages, MARKET_DEFAULT_LANGUAGE],
      useFactory: (read: ReadMarketLanguages, defaults: MarketDefaultLanguage) =>
        new LanguagesFacadeImplementation(read, defaults),
    },
    { provide: MARKET_LANGUAGES, useExisting: LANGUAGES_FACADE },
    {
      // The synchronous snapshot for modules whose ports answer without waiting (phase 3b).
      provide: MARKET_LOCALES,
      inject: [
        UNIT_OF_WORK,
        MARKET_LANGUAGE_REPOSITORY,
        MARKET_DEFAULT_LANGUAGE,
        HostedMarketContexts,
        MarketRegistry,
      ],
      useFactory: (
        unitOfWork: LanguagesDependencies['unitOfWork'],
        languages: LanguagesDependencies['languages'],
        defaults: MarketDefaultLanguage,
        hosted: HostedMarketContexts,
        markets: MarketRegistry,
      ) =>
        new CachedMarketLocales(
          { unitOfWork, languages, defaults },
          hosted,
          (market) => markets.get(market.marketId).supportedLocales,
        ),
    },
  ],
  exports: [LANGUAGES_FACADE, MARKET_LANGUAGES, MARKET_LOCALES],
})
export class LanguagesModule {}
