import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import type { TranslationManifestSource } from './ports/translation-manifest-source';
import type { TranslationRepository } from './ports/translation.repository';

/** What the translation-store use cases may need; one object built from the same ports. */
export interface TranslationsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly translations: TranslationRepository;
  readonly languages: MarketLanguageRepository;
  readonly defaults: MarketDefaultLanguage;
  readonly manifest: TranslationManifestSource;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
