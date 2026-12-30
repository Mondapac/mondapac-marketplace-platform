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
export type {
  Manifest,
  ManifestKey,
  ManifestSources,
  Panel,
  TranslatableText,
  TranslationKind,
} from './manifest';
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
  AI_DRAFT_COLUMNS,
  HUMAN_REVIEW_COLUMN,
  AI_SOURCE_NAME,
  aiDraftColumn,
  glossaryFor,
  judgeDraft,
  MAX_DETAILS,
  planJob,
  readingId,
  recheckDraft,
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
export {
  CERTIFICATE_NAMES,
  HUMAN_REVIEW_KEYS,
  isHumanReviewKey,
  needsHumanReview,
} from './human-review';
export { checkTranslation, describePlaceholders, shapeOf } from './icu';
export { translatorNote } from './notes';
export { PAGE_FILE_COLUMNS, PageFileError, pageTextsOf, type PageTexts } from './page-texts';
export type {
  ArgumentKind,
  MessageShape,
  PlaceholderNote,
  TranslationProblem,
  TranslationProblemCode,
} from './icu';
