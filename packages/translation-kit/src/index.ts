export { fingerprintOf } from './fingerprint';
export {
  areaOf,
  buildManifest,
  flattenMessages,
  flattenPanelMessages,
  isBuyerIdentityMailKey,
  KEY_PATTERN,
  PANEL_KEY_PREFIX,
  PANELS,
  panelMessages,
  panelOfKey,
  TRANSLATION_KINDS,
} from './manifest';
export type { Manifest, ManifestKey, ManifestSources, Panel, TranslationKind } from './manifest';
export { checkTranslation, describePlaceholders, shapeOf } from './icu';
export { translatorNote } from './notes';
export type {
  ArgumentKind,
  MessageShape,
  PlaceholderNote,
  TranslationProblem,
  TranslationProblemCode,
} from './icu';
