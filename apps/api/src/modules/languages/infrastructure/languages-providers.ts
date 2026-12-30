import { LANGUAGE_SEED_SOURCE, type LanguageSeedSource } from '../application/ports/language-seed';
import { FileLanguageSeedSource } from './file-language-seed';
import type { FactoryProvider } from '@nestjs/common';
import type { ImportFileParser } from '@mondapac/platform-import';
import { xlsxParser } from '../../../platform/xlsx-import/isolated-xlsx-parser';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  RAW_READ_PORT,
  type RawReadPort,
} from '../../../platform/persistence/raw-reads/raw-read-port';
import {
  MARKET_DEFAULT_LANGUAGE,
  type MarketDefaultLanguage,
} from '../application/ports/market-default-language';
import {
  MARKET_LANGUAGE_REPOSITORY,
  type MarketLanguageRepository,
} from '../application/ports/market-language.repository';
import { MALWARE_SCANNER, type MalwareScanner } from '../../../platform/malware/malware-scanner';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import { FIXED_LIST_COVERAGE } from '../../../platform/languages/fixed-list-coverage';
import { FIXED_LISTS_READER } from '../application/ports/fixed-lists';
import { SIGN_OFF_FILES, type SignOffFiles } from '../application/ports/sign-off-files';
import {
  SIGN_OFF_REPOSITORY,
  type SignOffRepository,
} from '../application/ports/sign-off.repository';
import { FixedListsRegistry } from './fixed-lists-registry';
import { FIXED_TEXT_FLAG_REPOSITORY } from '../application/ports/fixed-text-flags';
import { PrismaFixedTextFlagRepository } from './prisma-fixed-text-flag.repository';
import { LEGAL_PAGE_ENGLISH } from '../../../platform/languages/legal-page-english';
import { LEGAL_PAGES_READER } from '../application/ports/legal-pages';
import { LegalPagesRegistry } from './legal-pages-registry';
import { BuyerLanguageCountRegistryImpl } from './buyer-language-count-registry';
import { BUYER_LANGUAGE_COUNTER } from '../application/ports/buyer-language-count';
import { BUYER_LANGUAGE_COUNT } from '../../../platform/languages/buyer-language-count';
import { ObjectSignOffFiles } from './object-sign-off-files';
import { PrismaSignOffRepository } from './prisma-sign-off.repository';
import {
  TRANSLATION_MANIFEST_SOURCE,
  type TranslationManifestSource,
} from '../application/ports/translation-manifest-source';
import {
  TRANSLATION_REPOSITORY,
  type TranslationRepository,
} from '../application/ports/translation.repository';
import {
  TRANSLATION_FILE_PARSER,
  TRANSLATION_WORKBOOK_WRITER,
  type TranslationWorkbookWriter,
} from '../application/ports/translation-workbook';
import { ExceljsTranslationWorkbook } from './exceljs-translation-workbook';
import {
  AUTHORISATION_CHECK,
  LIVE_ADMIN_CHECK,
  type AuthorisationCheck,
  type LiveAdminCheck,
} from '../../../platform/authz';
import { PREVIEW_SECRETS, type PreviewSecrets } from '../application/ports/preview-secrets';
import {
  PREVIEW_SESSION_REPOSITORY,
  type PreviewSessionRepository,
} from '../application/ports/preview-session.repository';
import { PREVIEW_SITE, type PreviewSite } from '../application/ports/preview-site';
import {
  PREVIEW_STAFF_CHECK,
  type PreviewStaffCheck,
} from '../application/ports/preview-staff-check';
import { StartLanguagePreview } from '../application/use-cases/start-language-preview.use-case';
import { ConfigPreviewSite } from './config-preview-site';
import { LiveAdminPreviewStaffCheck } from './live-admin-preview-staff-check';
import { PrismaPreviewSessionRepository } from './prisma-preview-session.repository';
import { RandomPreviewSecrets } from './random-preview-secrets';
import { BuildTranslationManifestSource } from './build-translation-manifest-source';
import { PrismaTranslationRepository } from './prisma-translation.repository';
import { ConfigMarketDefaultLanguage } from './config-market-default-language';
import { PrismaMarketLanguageRepository } from './prisma-market-language.repository';
import {
  PANEL_LANGUAGE_REPOSITORY,
  type PanelLanguageRepository,
} from '../application/ports/panel-language.repository';
import {
  TRANSLATOR_ACCESS,
  type TranslatorAccessReader,
} from '../application/ports/translator-access';
import {
  TRANSLATOR_SCOPE_REPOSITORY,
  type TranslatorScopeRepository,
} from '../application/ports/translator-scope.repository';
import { StoreTranslatorAccess } from '../application/translator-scope-flow';
import { ListTranslatorScopes } from '../application/use-cases/list-translator-scopes.use-case';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { AuthorisedLanguageManagerCheck } from './authorised-language-manager-check';
import { PrismaPanelLanguageRepository } from './prisma-panel-language.repository';
import { PrismaTranslatorScopeRepository } from './prisma-translator-scope.repository';

/** Binds the ports of languages. Only this layer may reach `PrismaService`. */
export const languagesProviders: readonly FactoryProvider[] = [
  {
    provide: MARKET_LANGUAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketLanguageRepository =>
      new PrismaMarketLanguageRepository(prisma),
  },
  {
    provide: TRANSLATION_REPOSITORY,
    inject: [PrismaService, RAW_READ_PORT],
    useFactory: (prisma: PrismaService, rawReads: RawReadPort): TranslationRepository =>
      new PrismaTranslationRepository(prisma, rawReads),
  },
  {
    provide: LANGUAGE_SEED_SOURCE,
    useFactory: (): LanguageSeedSource => new FileLanguageSeedSource(),
  },
  {
    provide: TRANSLATION_MANIFEST_SOURCE,
    useFactory: (): TranslationManifestSource => new BuildTranslationManifestSource(),
  },
  {
    provide: TRANSLATION_WORKBOOK_WRITER,
    useFactory: (): TranslationWorkbookWriter => new ExceljsTranslationWorkbook(),
  },
  {
    // The shared XLSX reader: zip limits, no macro or formula, an isolated worker with a heap and
    // time limit, one parse at a time per process.
    provide: TRANSLATION_FILE_PARSER,
    useFactory: (): ImportFileParser => xlsxParser,
  },
  {
    provide: MARKET_DEFAULT_LANGUAGE,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketDefaultLanguage =>
      new ConfigMarketDefaultLanguage(markets),
  },
  {
    provide: PREVIEW_SESSION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PreviewSessionRepository =>
      new PrismaPreviewSessionRepository(prisma),
  },
  { provide: PREVIEW_SECRETS, useFactory: (): PreviewSecrets => new RandomPreviewSecrets() },
  {
    provide: PREVIEW_SITE,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PreviewSite => new ConfigPreviewSite(markets),
  },
  {
    // Every read of a preview asks identity again: live session, active admin, the start's rule.
    provide: PREVIEW_STAFF_CHECK,
    inject: [LIVE_ADMIN_CHECK],
    useFactory: (live: LiveAdminCheck): PreviewStaffCheck =>
      new LiveAdminPreviewStaffCheck(live, StartLanguagePreview.access),
  },
  {
    provide: PANEL_LANGUAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PanelLanguageRepository =>
      new PrismaPanelLanguageRepository(prisma),
  },
  {
    provide: TRANSLATOR_SCOPE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TranslatorScopeRepository =>
      new PrismaTranslatorScopeRepository(prisma),
  },
  {
    // Without a scope, only an account that manages the Market's languages translates everything.
    provide: TRANSLATOR_ACCESS,
    inject: [UNIT_OF_WORK, TRANSLATOR_SCOPE_REPOSITORY, AUTHORISATION_CHECK],
    useFactory: (
      unitOfWork: UnitOfWork,
      scopes: TranslatorScopeRepository,
      authorisation: AuthorisationCheck,
    ): TranslatorAccessReader =>
      new StoreTranslatorAccess(
        unitOfWork,
        scopes,
        new AuthorisedLanguageManagerCheck(authorisation, ListTranslatorScopes.access),
      ),
  },
  {
    provide: SIGN_OFF_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SignOffRepository => new PrismaSignOffRepository(prisma),
  },
  {
    provide: SIGN_OFF_FILES,
    inject: [OBJECT_STORE, MALWARE_SCANNER],
    useFactory: (store: ObjectStore, scanner: MalwareScanner): SignOffFiles =>
      new ObjectSignOffFiles(store, scanner),
  },
  {
    provide: FIXED_TEXT_FLAG_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaFixedTextFlagRepository(prisma),
  },
  {
    // One registry: the binding module binds the owners of fixed lists; the gate reads it.
    provide: FIXED_LISTS_READER,
    useFactory: (): FixedListsRegistry => new FixedListsRegistry(),
  },
  {
    provide: FIXED_LIST_COVERAGE,
    inject: [FIXED_LISTS_READER],
    useFactory: (registry: FixedListsRegistry): FixedListsRegistry => registry,
  },
  {
    // Bound to identity's count at start (LanguagesGateBindingModule); unknown until then.
    provide: BUYER_LANGUAGE_COUNTER,
    useFactory: (): BuyerLanguageCountRegistryImpl => new BuyerLanguageCountRegistryImpl(),
  },
  {
    provide: BUYER_LANGUAGE_COUNT,
    inject: [BUYER_LANGUAGE_COUNTER],
    useFactory: (registry: BuyerLanguageCountRegistryImpl): BuyerLanguageCountRegistryImpl =>
      registry,
  },
  {
    // Bound to the published legal pages at start (LanguagesGateBindingModule); unknown until then.
    provide: LEGAL_PAGES_READER,
    useFactory: (): LegalPagesRegistry => new LegalPagesRegistry(),
  },
  {
    provide: LEGAL_PAGE_ENGLISH,
    inject: [LEGAL_PAGES_READER],
    useFactory: (registry: LegalPagesRegistry): LegalPagesRegistry => registry,
  },
];
