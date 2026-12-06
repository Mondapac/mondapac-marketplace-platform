import type { FactoryProvider } from '@nestjs/common';
import type { ImportFileParser } from '@mondapac/platform-import';
import { xlsxParser } from '../../../platform/xlsx-import/isolated-xlsx-parser';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MARKET_DEFAULT_LANGUAGE,
  type MarketDefaultLanguage,
} from '../application/ports/market-default-language';
import {
  MARKET_LANGUAGE_REPOSITORY,
  type MarketLanguageRepository,
} from '../application/ports/market-language.repository';
import {
  PENDING_PUBLISH_GATE,
  PUBLISH_GATE,
  type PublishGate,
} from '../application/ports/publish-gate';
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
import { BuildTranslationManifestSource } from './build-translation-manifest-source';
import { PrismaTranslationRepository } from './prisma-translation.repository';
import { ConfigMarketDefaultLanguage } from './config-market-default-language';
import { PrismaMarketLanguageRepository } from './prisma-market-language.repository';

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
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TranslationRepository =>
      new PrismaTranslationRepository(prisma),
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
    // Fail closed until build phase 10 brings the full gate.
    provide: PUBLISH_GATE,
    useFactory: (): PublishGate => PENDING_PUBLISH_GATE,
  },
];
