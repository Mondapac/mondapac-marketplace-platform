export { fingerprintOf } from './fingerprint';
export {
  areaOf,
  buildManifest,
  flattenMessages,
  isBuyerIdentityMailKey,
  KEY_PATTERN,
  TRANSLATION_KINDS,
} from './manifest';
export type { Manifest, ManifestKey, ManifestSources, TranslationKind } from './manifest';
export { checkTranslation, describePlaceholders, shapeOf } from './icu';
export { translatorNote } from './notes';
export type {
  ArgumentKind,
  MessageShape,
  PlaceholderNote,
  TranslationProblem,
  TranslationProblemCode,
} from './icu';
