// Public contracts of the languages module (ADR-0008, ADR-0057): the facade and its token, the
// permission catalogue, the step-up actions, the events and the supported-language registry.
// Other modules may import only what this file exports, through ../index.ts.
export {
  LANGUAGES_FACADE,
  type LanguagesFacade,
  type MailTextInForce,
  type PageTextSync,
} from './languages.facade';
export { FIXED_TEXT_FLAGS, type FixedTextFlags } from './fixed-text-flags';
export type { TranslationCatalogue } from './translation-catalogue';
export {
  LANGUAGES_LANGUAGE_MANAGE,
  LANGUAGES_LANGUAGE_VIEW,
  LANGUAGES_PERMISSIONS,
  LANGUAGES_TRANSLATION_APPROVE,
  LANGUAGES_TRANSLATION_EDIT,
} from './permissions';
export { LANGUAGES_PUBLISH_STEP_UP, LANGUAGES_STEP_UP_ACTIONS } from './step-up';
export { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
export {
  LanguageAdded,
  LanguagePublished,
  LanguageRemoved,
  LanguageTurnedOff,
  PanelLanguagePublished,
  PanelLanguageTurnedOff,
} from '../domain/events';
export {
  SUPPORTED_LANGUAGE_CODES,
  SUPPORTED_LANGUAGES,
  supportedLanguage,
  type SupportedLanguage,
  type SupportedLanguageCode,
} from '../domain/supported-languages';
