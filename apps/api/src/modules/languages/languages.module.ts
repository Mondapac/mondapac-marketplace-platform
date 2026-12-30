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
import {
  CONTENT_LANGUAGES,
  type ContentLanguages,
} from '../../platform/languages/content-languages';
import {
  MAIL_TRANSLATIONS,
  type MailTranslations,
} from '../../platform/languages/mail-translations';
import { MARKET_LANGUAGES } from '../../platform/languages/market-languages';
import { MARKET_LOCALES, type MarketLocales } from '../../platform/languages/market-locales';
import { PANEL_LANGUAGES, type PanelLanguages } from '../../platform/languages/panel-languages';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { HostedMarketContexts } from '../../platform/languages/hosted-market-contexts';
import { IdentityModule } from '../identity';
import { ListsModule, registerLists } from '../lists';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import type { LanguagesDependencies } from './application/languages-dependencies';
import {
  MARKET_DEFAULT_LANGUAGE,
  type MarketDefaultLanguage,
} from './application/ports/market-default-language';
import { MARKET_LANGUAGE_REPOSITORY } from './application/ports/market-language.repository';
import { PUBLISH_GATE, type PublishGate } from './application/ports/publish-gate';
import { StorePublishGate, type GateDependencies } from './application/gate-flow';
import { FIXED_LISTS_READER } from './application/ports/fixed-lists';
import { SIGN_OFF_FILES } from './application/ports/sign-off-files';
import { SIGN_OFF_REPOSITORY } from './application/ports/sign-off.repository';
import { AddLegalSignOff } from './application/use-cases/add-legal-sign-off.use-case';
import { ReadLegalSignOffFile } from './application/use-cases/read-legal-sign-off-file.use-case';
import { SignNativeReview } from './application/use-cases/sign-native-review.use-case';
import { ViewLanguageGate } from './application/use-cases/view-language-gate.use-case';
import { ViewTurnOffImpact } from './application/use-cases/view-turn-off-impact.use-case';
import { BUYER_LANGUAGE_COUNTER } from './application/ports/buyer-language-count';
import { LEGAL_PAGES_READER } from './application/ports/legal-pages';
import { LEGAL_PAGE_ENGLISH } from '../../platform/languages/legal-page-english';
import { BUYER_LANGUAGE_COUNT } from '../../platform/languages/buyer-language-count';
import { FIXED_LIST_COVERAGE } from '../../platform/languages/fixed-list-coverage';
import {
  AdminLanguageGateController,
  AdminLegalSignOffController,
} from './presentation/gate.controller';
import type { TranslationListDependencies } from './application/translation-list-flow';
import type { TranslationsDependencies } from './application/translations-dependencies';
import {
  TRANSLATION_FILE_PARSER,
  TRANSLATION_WORKBOOK_WRITER,
} from './application/ports/translation-workbook';
import { TRANSLATION_MANIFEST_SOURCE } from './application/ports/translation-manifest-source';
import { TRANSLATION_REPOSITORY } from './application/ports/translation.repository';
import type { PreviewDependencies } from './application/preview-flow';
import type { FixedTextFlagsDependencies } from './application/fixed-text-flags-flow';
import { FIXED_TEXT_FLAG_REPOSITORY } from './application/ports/fixed-text-flags';
import { FlagFixedTexts } from './application/use-cases/flag-fixed-texts.use-case';
import { FlagFixedTextsSystem } from './application/use-cases/flag-fixed-texts-system.use-case';
import { MarkFixedTextsReviewed } from './application/use-cases/mark-fixed-texts-reviewed.use-case';
import { ViewFixedTextFlags } from './application/use-cases/view-fixed-text-flags.use-case';
import { FIXED_TEXT_FLAGS, type FixedTextFlags } from './contracts/fixed-text-flags';
import { AdminFixedTextFlagsController } from './presentation/fixed-text-flags.controller';
import { PREVIEW_SECRETS } from './application/ports/preview-secrets';
import { PREVIEW_SESSION_REPOSITORY } from './application/ports/preview-session.repository';
import { PREVIEW_SITE } from './application/ports/preview-site';
import { PREVIEW_STAFF_CHECK } from './application/ports/preview-staff-check';
import { EndLanguagePreview } from './application/use-cases/end-language-preview.use-case';
import { ReadLanguagePreview } from './application/use-cases/read-language-preview.use-case';
import { RedeemLanguagePreview } from './application/use-cases/redeem-language-preview.use-case';
import { StartLanguagePreview } from './application/use-cases/start-language-preview.use-case';
import {
  AdminLanguagePreviewController,
  AdminPanelLanguagePreviewController,
  PublicLanguagePreviewController,
  SellerLanguagePreviewController,
} from './presentation/preview.controller';
import { ApproveAiDrafts } from './application/use-cases/approve-ai-drafts.use-case';
import { MarkHumanReviewed } from './application/use-cases/mark-human-reviewed.use-case';
import { ListAiDraftParts } from './application/use-cases/list-ai-draft-parts.use-case';
import { SampleAiDrafts } from './application/use-cases/sample-ai-drafts.use-case';
import { ApproveTranslation } from './application/use-cases/approve-translation.use-case';
import { ExportTranslations } from './application/use-cases/export-translations.use-case';
import { ImportTranslations } from './application/use-cases/import-translations.use-case';
import { ListTranslationFileParts } from './application/use-cases/list-translation-file-parts.use-case';
import { ListTranslations } from './application/use-cases/list-translations.use-case';
import { ListTranslationsToApprove } from './application/use-cases/list-translations-to-approve.use-case';
import { ReadCatalogueVersion } from './application/use-cases/read-catalogue-version.use-case';
import { ReadTranslationCatalogue } from './application/use-cases/read-translation-catalogue.use-case';
import { ReadMailCatalogue } from './application/use-cases/read-mail-catalogue.use-case';
import { SaveTranslation } from './application/use-cases/save-translation.use-case';
import { SyncTranslationKeys } from './application/use-cases/sync-translation-keys.use-case';
import { SyncPageTexts } from './application/use-cases/sync-page-texts.use-case';
import { CountMailLanguages } from './application/use-cases/count-mail-languages.use-case';
import { SyncMailText } from './application/use-cases/sync-mail-text.use-case';
import { ReadOutdatedMailKeys } from './application/use-cases/read-outdated-mail-keys.use-case';
import { ReadPageTexts } from './application/use-cases/read-page-texts.use-case';
import { ReadReviewedPageKeys } from './application/use-cases/read-reviewed-page-keys.use-case';
import { ViewTranslationCoverage } from './application/use-cases/view-translation-coverage.use-case';
import { CountTranslationGroups } from './application/use-cases/count-translation-groups.use-case';
import { ExportTranslationGroups } from './application/use-cases/export-translation-groups.use-case';
import { ListTranslatableLanguages } from './application/use-cases/list-translatable-languages.use-case';
import { ListTranslationGroups } from './application/use-cases/list-translation-groups.use-case';
import { LANGUAGES_LISTS } from './application/saved-filters/list-definitions';
import { AddLanguage } from './application/use-cases/add-language.use-case';
import { PublishLanguage } from './application/use-cases/publish-language.use-case';
import { ReadMarketLanguages } from './application/use-cases/read-market-languages.use-case';
import { ReadContentLanguages } from './application/use-cases/read-content-languages.use-case';
import { RemoveLanguage } from './application/use-cases/remove-language.use-case';
import { TurnOffLanguage } from './application/use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from './application/use-cases/view-language-history.use-case';
import { ViewMarketLanguages } from './application/use-cases/view-market-languages.use-case';
import { LANGUAGES_FACADE, type LanguagesFacade } from './contracts/languages.facade';
import { LANGUAGES_PERMISSIONS } from './contracts/permissions';
import { LANGUAGES_STEP_UP_ACTIONS } from './contracts/step-up';
import { LANGUAGES_AUDIT_ACTIONS } from './domain/audit';
import { LANGUAGES_EVENTS } from './domain/events';
import { CachedMarketLocales } from './infrastructure/cached-market-locales';
import { languagesProviders } from './infrastructure/languages-providers';
import { AdminLanguagesController } from './presentation/languages.controller';
import { syncTranslationKeysJob } from './presentation/jobs/sync-translation-keys.job';
import { LanguagesFacadeImplementation } from './presentation/languages.facade';
import { PublicCatalogueController } from './presentation/catalogue.controller';
import { AdminTranslationListController } from './presentation/translation-list.controller';
import { AdminTranslationsController } from './presentation/translations.controller';
import { MarkPanelPagesSeen } from './application/use-cases/mark-panel-pages-seen.use-case';
import { PublishPanelLanguage } from './application/use-cases/publish-panel-language.use-case';
import { TurnOffPanelLanguage } from './application/use-cases/turn-off-panel-language.use-case';
import { ViewLanguageSurfaces } from './application/use-cases/view-language-surfaces.use-case';
import { ViewPanelLanguageGate } from './application/use-cases/view-panel-language-gate.use-case';
import { ReadPanelLanguages } from './application/use-cases/read-panel-languages.use-case';
import { ReadPanelSignInTexts } from './application/use-cases/read-panel-sign-in-texts.use-case';
import { ReadPanelTexts } from './application/use-cases/read-panel-texts.use-case';
import { ReadPanelTextsVersion } from './application/use-cases/read-panel-texts-version.use-case';
import { ListTranslatorScopes } from './application/use-cases/list-translator-scopes.use-case';
import { SetTranslatorScope } from './application/use-cases/set-translator-scope.use-case';
import { RemoveTranslatorScope } from './application/use-cases/remove-translator-scope.use-case';
import { SeedStartingLanguages } from './application/use-cases/seed-starting-languages.use-case';
import type { SeedLanguagesDependencies } from './application/seed-languages-flow';
import { LANGUAGE_SEED_SOURCE } from './application/ports/language-seed';
import { seedStartingLanguagesJob } from './presentation/jobs/seed-starting-languages.job';
import type { PanelLanguagesDependencies } from './application/panel-languages-dependencies';
import type { TranslatorScopeDependencies } from './application/translator-scope-flow';
import { PANEL_LANGUAGE_REPOSITORY } from './application/ports/panel-language.repository';
import { TRANSLATOR_ACCESS } from './application/ports/translator-access';
import { TRANSLATOR_SCOPE_REPOSITORY } from './application/ports/translator-scope.repository';
import { PANEL_DEFAULT_LANGUAGE } from './domain/surfaces';
import { AdminPanelLanguagesController } from './presentation/panel-languages.controller';
import {
  AdminPanelTextsController,
  AdminSignInTextsController,
  SellerPanelTextsController,
  SellerSignInTextsController,
} from './presentation/panel-texts.controller';
import { AdminTranslatorScopesController } from './presentation/translator-scopes.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: LanguagesDependencies) => U;

const PORTS: readonly [keyof LanguagesDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['panels', PANEL_LANGUAGE_REPOSITORY],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['gate', PUBLISH_GATE],
  ['signOffs', SIGN_OFF_REPOSITORY],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const PANEL_PORTS: readonly [keyof PanelLanguagesDependencies, InjectionToken][] = [
  ...PORTS,
  ['translations', TRANSLATION_REPOSITORY],
];

const SEED_PORTS: readonly [keyof SeedLanguagesDependencies, InjectionToken][] = [
  ...PANEL_PORTS,
  ['manifest', TRANSLATION_MANIFEST_SOURCE],
  ['seed', LANGUAGE_SEED_SOURCE],
];

const SCOPE_PORTS: readonly [keyof TranslatorScopeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['scopes', TRANSLATOR_SCOPE_REPOSITORY],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
];

const TRANSLATION_PORTS: readonly [keyof TranslationListDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['translations', TRANSLATION_REPOSITORY],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['manifest', TRANSLATION_MANIFEST_SOURCE],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['sheetWriter', SHEET_WRITER],
  ['workbook', TRANSLATION_WORKBOOK_WRITER],
  ['fileParser', TRANSLATION_FILE_PARSER],
  ['translators', TRANSLATOR_ACCESS],
];

const PREVIEW_PORTS: readonly [keyof PreviewDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['previews', PREVIEW_SESSION_REPOSITORY],
  ['translators', TRANSLATOR_ACCESS],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['translations', TRANSLATION_REPOSITORY],
  ['secrets', PREVIEW_SECRETS],
  ['staff', PREVIEW_STAFF_CHECK],
  ['site', PREVIEW_SITE],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const FIXED_TEXT_PORTS: readonly [keyof FixedTextFlagsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['flags', FIXED_TEXT_FLAG_REPOSITORY],
  ['fixedLists', FIXED_LISTS_READER],
  ['translators', TRANSLATOR_ACCESS],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
];

const GATE_PORTS: readonly [keyof GateDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['languages', MARKET_LANGUAGE_REPOSITORY],
  ['translations', TRANSLATION_REPOSITORY],
  ['translators', TRANSLATOR_ACCESS],
  ['signOffs', SIGN_OFF_REPOSITORY],
  ['files', SIGN_OFF_FILES],
  ['fixedLists', FIXED_LISTS_READER],
  ['buyers', BUYER_LANGUAGE_COUNTER],
  ['legalPages', LEGAL_PAGES_READER],
  ['defaults', MARKET_DEFAULT_LANGUAGE],
  ['manifest', TRANSLATION_MANIFEST_SOURCE],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The gate's dependency object (build phase 10), shared by the gate and its use cases. */
const GATE_DEPENDENCIES = Symbol('GATE_DEPENDENCIES');

type GateUseCaseClass<U> = new (gate: UseCaseGate, deps: GateDependencies) => U;

function gateUseCaseProvider<U>(type: GateUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, GATE_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: GateDependencies) => new type(gate, deps),
  };
}

type PreviewUseCaseClass<U> = new (gate: UseCaseGate, deps: PreviewDependencies) => U;

/** The staff-preview use cases (build phase 8) share one dependency object. */
function previewUseCaseProvider<U>(type: PreviewUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PREVIEW_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PREVIEW_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PreviewDependencies,
      ),
  };
}

type TranslationUseCaseClass<U> = new (gate: UseCaseGate, deps: TranslationsDependencies) => U;

/** The translation-store use cases share one dependency object, built from the same ports. */
function translationUseCaseProvider<U>(type: TranslationUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...TRANSLATION_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          TRANSLATION_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as TranslationsDependencies,
      ),
  };
}

/** A use case over its own set of ports (the panels' languages, the translators' scopes). */
function portsProvider<D extends object, U>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: readonly (readonly [keyof D, InjectionToken])[],
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...ports.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(ports.map(([name], index) => [name, values[index]])) as unknown as D,
      ),
  };
}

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
 * Publishing needs a green gate and a fresh two-step code;
 * turning off needs a reason and no code. Other modules read the Market's languages through
 * {@link LANGUAGES_FACADE}; identity, which may import no module, reads the same answers through
 * the platform token {@link MARKET_LANGUAGES}, which is why this module is global (like
 * system-requests). languages imports identity (whether an account manages the languages) and lists (saved
 * filters), no other module. The translation store (build phase 5: the key
 * catalogue synced from the build-time manifest as a release step, translations per Market and
 * language with the ICU and claim checks, the second approval of sensitive texts, and the versioned
 * catalogue of Published languages) lives in the same module, and so does the staff preview of a
 * Draft language on the buyer site (build phase 8). The full publish gate (build phase 10): six
 * checks, the lawyer's sign-off of the legal pages and the native reviewer's sign-off; the owners of
 * fixed lists (catalog, certification) are bound to {@link FIXED_LIST_COVERAGE} by
 * `LanguagesGateBindingModule`, which keeps languages from importing their modules. Each panel has
 * its own published languages, gate and private texts, and a translator's account may be limited to
 * languages and surfaces (ADR-0068).
 */
@Global()
@Module({
  imports: [IdentityModule, ListsModule],
  controllers: [
    AdminLanguagesController,
    AdminTranslationsController,
    AdminTranslationListController,
    PublicCatalogueController,
    AdminLanguagePreviewController,
    PublicLanguagePreviewController,
    SellerLanguagePreviewController,
    AdminPanelLanguagePreviewController,
    AdminLanguageGateController,
    AdminFixedTextFlagsController,
    AdminLegalSignOffController,
    AdminPanelLanguagesController,
    AdminTranslatorScopesController,
    AdminPanelTextsController,
    SellerPanelTextsController,
    AdminSignInTextsController,
    SellerSignInTextsController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('languages'),
    PersistenceModule.outboxWriterFor('languages'),
    PersistenceModule.rawReadFor('languages'),
    registerAuditActions('languages', LANGUAGES_AUDIT_ACTIONS),
    registerLists('languages', LANGUAGES_LISTS),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    registerEvents('languages', LANGUAGES_EVENTS),
    registerPermissions('languages', LANGUAGES_PERMISSIONS),
    registerStepUpActions('languages', LANGUAGES_STEP_UP_ACTIONS),
    ...languagesProviders,
    {
      provide: GATE_DEPENDENCIES,
      inject: GATE_PORTS.map(([, token]) => token),
      useFactory: (...values: unknown[]): GateDependencies =>
        Object.fromEntries(
          GATE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as GateDependencies,
    },
    {
      // The full gate (build phase 10), asked again on the server at publish time.
      provide: PUBLISH_GATE,
      inject: [GATE_DEPENDENCIES],
      useFactory: (deps: GateDependencies): PublishGate => new StorePublishGate(deps),
    },
    ...[
      ViewLanguageGate,
      AddLegalSignOff,
      ReadLegalSignOffFile,
      SignNativeReview,
      ViewTurnOffImpact,
    ].map((type) => gateUseCaseProvider(type as GateUseCaseClass<unknown>)),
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
    ...[
      SaveTranslation,
      ListTranslationFileParts,
      ExportTranslations,
      ImportTranslations,
      ApproveTranslation,
      MarkHumanReviewed,
      ListAiDraftParts,
      SampleAiDrafts,
      ApproveAiDrafts,
      ListTranslations,
      ListTranslationsToApprove,
      ViewTranslationCoverage,
      ListTranslationGroups,
      ListTranslatableLanguages,
      CountTranslationGroups,
      ExportTranslationGroups,
      SyncTranslationKeys,
      ReadTranslationCatalogue,
      ReadMailCatalogue,
      ReadCatalogueVersion,
      SyncPageTexts,
      ReadPageTexts,
      ReadReviewedPageKeys,
      SyncMailText,
      CountMailLanguages,
      ReadOutdatedMailKeys,
    ].map((type) => translationUseCaseProvider(type as TranslationUseCaseClass<unknown>)),
    ...[StartLanguagePreview, RedeemLanguagePreview, ReadLanguagePreview, EndLanguagePreview].map(
      (type) => previewUseCaseProvider(type as PreviewUseCaseClass<unknown>),
    ),
    portsProvider(MarkPanelPagesSeen, PANEL_PORTS),
    portsProvider(PublishPanelLanguage, PANEL_PORTS),
    portsProvider(TurnOffPanelLanguage, PANEL_PORTS),
    portsProvider(ViewLanguageSurfaces, PANEL_PORTS),
    portsProvider(ViewPanelLanguageGate, PANEL_PORTS),
    portsProvider(ReadPanelLanguages, PANEL_PORTS),
    portsProvider(ReadPanelSignInTexts, PANEL_PORTS),
    portsProvider(ReadPanelTexts, PANEL_PORTS),
    portsProvider(ReadPanelTextsVersion, PANEL_PORTS),
    portsProvider(SeedStartingLanguages, SEED_PORTS),
    portsProvider(ViewFixedTextFlags, FIXED_TEXT_PORTS),
    portsProvider(FlagFixedTexts, FIXED_TEXT_PORTS),
    portsProvider(MarkFixedTextsReviewed, FIXED_TEXT_PORTS),
    portsProvider(FlagFixedTextsSystem, FIXED_TEXT_PORTS),
    {
      provide: FIXED_TEXT_FLAGS,
      inject: [FlagFixedTextsSystem],
      useFactory: (flagTexts: FlagFixedTextsSystem): FixedTextFlags => ({
        async flag(context, language, refs) {
          const result = await flagTexts.execute(context, { language, refs });
          return result.ok ? { ok: true, ...result.value } : { ok: false, code: result.error.code };
        },
      }),
    },
    portsProvider(ListTranslatorScopes, SCOPE_PORTS),
    portsProvider(SetTranslatorScope, SCOPE_PORTS),
    portsProvider(RemoveTranslatorScope, SCOPE_PORTS),
    registerJobsFrom('languages', [SyncTranslationKeys], (sync: SyncTranslationKeys) => [
      syncTranslationKeysJob(sync),
    ]),
    registerJobsFrom('languages', [SeedStartingLanguages], (seed: SeedStartingLanguages) => [
      seedStartingLanguagesJob(seed),
    ]),
    {
      provide: LANGUAGES_FACADE,
      inject: [
        ReadMarketLanguages,
        MARKET_DEFAULT_LANGUAGE,
        ReadTranslationCatalogue,
        ReadMailCatalogue,
        SyncPageTexts,
        ReadPageTexts,
        ReadReviewedPageKeys,
        SyncMailText,
        CountMailLanguages,
        ReadOutdatedMailKeys,
      ],
      useFactory: (
        read: ReadMarketLanguages,
        defaults: MarketDefaultLanguage,
        catalogue: ReadTranslationCatalogue,
        mailCatalogue: ReadMailCatalogue,
        syncPages: SyncPageTexts,
        readPages: ReadPageTexts,
        reviewed: ReadReviewedPageKeys,
        syncMail: SyncMailText,
        countLanguages: CountMailLanguages,
        outdatedKeys: ReadOutdatedMailKeys,
      ) =>
        new LanguagesFacadeImplementation(
          read,
          defaults,
          catalogue,
          mailCatalogue,
          { sync: syncPages, read: readPages, reviewed },
          { sync: syncMail, count: countLanguages, outdated: outdatedKeys },
        ),
    },
    { provide: MARKET_LANGUAGES, useExisting: LANGUAGES_FACADE },
    {
      // The mails of identity, which imports no module (email texts plan PR 1.4).
      provide: MAIL_TRANSLATIONS,
      inject: [LANGUAGES_FACADE],
      useFactory: (facade: LanguagesFacade): MailTranslations => ({
        textsIn: (context, language) => facade.translationCatalogue(context, language),
      }),
    },
    {
      // What a panel offers its users (ADR-0068 decision 4), for identity, which imports no module.
      provide: PANEL_LANGUAGES,
      inject: [ReadPanelLanguages],
      useFactory: (read: ReadPanelLanguages): PanelLanguages => ({
        async publishedOn(context, panel) {
          const result = await read.execute(context, { panel });
          return result.ok ? result.value : [PANEL_DEFAULT_LANGUAGE];
        },
      }),
    },
    {
      provide: ReadContentLanguages,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKET_LANGUAGE_REPOSITORY,
        MARKET_DEFAULT_LANGUAGE,
        MARKET_LOCALES,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: LanguagesDependencies['unitOfWork'],
        languages: LanguagesDependencies['languages'],
        defaults: MarketDefaultLanguage,
        locales: MarketLocales,
      ) => new ReadContentLanguages(gate, { unitOfWork, languages, defaults, locales }),
    },
    {
      // Names, direction and state for pages that keep a text per language (brands upgrade 3.1).
      provide: CONTENT_LANGUAGES,
      inject: [ReadContentLanguages],
      useFactory: (read: ReadContentLanguages): ContentLanguages => ({
        async contentLanguages(context) {
          const result = await read.execute(context);
          return result.ok ? result.value : null;
        },
      }),
    },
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
  exports: [
    LANGUAGES_FACADE,
    FIXED_TEXT_FLAGS,
    MARKET_LANGUAGES,
    MAIL_TRANSLATIONS,
    PANEL_LANGUAGES,
    CONTENT_LANGUAGES,
    MARKET_LOCALES,
    FIXED_LIST_COVERAGE,
    BUYER_LANGUAGE_COUNT,
    LEGAL_PAGE_ENGLISH,
  ],
})
export class LanguagesModule {}
