import type { LanguagesDependencies } from './languages-dependencies';
import type { TranslationRepository } from './ports/translation.repository';

/** What the use cases of the panels' languages may need; one object built from the same ports. */
export interface PanelLanguagesDependencies extends LanguagesDependencies {
  readonly translations: TranslationRepository;
}
