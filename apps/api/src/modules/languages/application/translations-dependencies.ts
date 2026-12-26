import type { ImportFileParser } from '@mondapac/platform-import';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import type { TranslationWorkbookWriter } from './ports/translation-workbook';
import type { TranslationManifestSource } from './ports/translation-manifest-source';
import type { TranslatorAccessReader } from './ports/translator-access';
import type { TranslationRepository } from './ports/translation.repository';

/** What the translation-store use cases may need; one object built from the same ports. */
export interface TranslationsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly translations: TranslationRepository;
  readonly languages: MarketLanguageRepository;
  readonly defaults: MarketDefaultLanguage;
  /** What the asking account may work on: asked before the unit of every use case below. */
  readonly translators: TranslatorAccessReader;
  readonly manifest: TranslationManifestSource;
  readonly audit: AuditWriter;
  /** The two-step code of an approval ({@link LANGUAGES_MAIL_APPROVE_STEP_UP}). */
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** The XLSX file of a language: written for the translator, read back by the import. */
  readonly workbook: TranslationWorkbookWriter;
  readonly fileParser: ImportFileParser;
}
