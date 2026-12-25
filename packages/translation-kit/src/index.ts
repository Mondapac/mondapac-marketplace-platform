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
export { DRAFT_DOUBTS, NO_DOUBT, draftFindings, isCopiedText, termsIn } from './draft-checks';
export type {
  DraftDoubt,
  DraftErrorCode,
  DraftFindings,
  DraftText,
  Glossary,
  GlossaryEntry,
  GlossaryTerm,
} from './draft-checks';
export {
  glossaryFor,
  judgeDraft,
  planJob,
  readingId,
  splitByWords,
  type DraftAnswer,
  type DraftProblem,
  type DraftRow,
  type Job,
  type JobText,
  type JudgeContext,
  type JudgedDraft,
  type Reading,
  type Verdict,
} from './draft-job';
export { HUMAN_ONLY_KEYS, isHumanOnlyKey } from './human-only';
export { checkTranslation, describePlaceholders, shapeOf } from './icu';
export { translatorNote } from './notes';
export type {
  ArgumentKind,
  MessageShape,
  PlaceholderNote,
  TranslationProblem,
  TranslationProblemCode,
} from './icu';
