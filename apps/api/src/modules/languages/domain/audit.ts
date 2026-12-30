import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { LANGUAGE_HISTORY_STATES, LANGUAGE_STATES } from './market-language';
import { LEGAL_PAGES } from './publish-gate';
import { AUTHOR_KINDS, KEY_KINDS, TRANSLATION_STATUSES } from './translation';
import { LANGUAGE_SURFACES, PANEL_SURFACES } from './surfaces';
import { SUPPORTED_LANGUAGE_CODES } from './supported-languages';

// The audited actions of the languages module, registered at boot with
// `registerAuditActions('languages', LANGUAGES_AUDIT_ACTIONS)`. Values are allow-listed enums: no
// free text (ADR-0009); a turn-off reason is on the language's history row.

/** The audit target type of a Market language; the target id is the row's id. */
export const MARKET_LANGUAGE_TARGET = 'languages.market-language';

/** An admin, or by the owner's order the system, added a language to the Market (a Draft, version 1). */
export const MarketLanguageAdded = defineAuditAction({
  action: 'languages.market-language.added',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  after: { language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES), version: auditField.integer() },
});

/**
 * An admin changed the state of a Market language: published it (with a fresh two-step code),
 * turned it off (with a reason) or removed a Draft never published (`removed`). The system only ever
 * publishes one, by the owner's order: which order is on the history row.
 */
export const MarketLanguageStateChanged = defineAuditAction({
  action: 'languages.market-language.state-changed',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  before: { state: auditField.enumOf(LANGUAGE_STATES) },
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    state: auditField.enumOf(LANGUAGE_HISTORY_STATES),
    version: auditField.integer(),
    /** Publish only. False: the admin was told that no native reader reviewed the language, and went on. */
    nativeReviewed: auditField.optional(auditField.boolean()),
    /** False: published by the owner’s order before the legal pages were published and signed. */
    legalPagesSigned: auditField.optional(auditField.boolean()),
  },
});

/** The audit target type of a translation; the target id is the translation row's id. */
export const TRANSLATION_TARGET = 'languages.translation';

/**
 * A translator saved a text (a Draft, a Reviewed text, or one that now waits for a second person), or
 * brought in an AI draft (`author` is `ai`; its model and run are on the revision row).
 * The text and the key are on the revision row, not in the audit row (ADR-0009: no free text).
 */
export const TranslationSaved = defineAuditAction({
  action: 'languages.translation.saved',
  targetType: TRANSLATION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    status: auditField.enumOf(TRANSLATION_STATUSES),
    sensitive: auditField.boolean(),
    version: auditField.integer(),
    author: auditField.optional(auditField.enumOf(AUTHOR_KINDS)),
  },
});

/** A second person approved a sensitive text, or one person an AI draft (`author`); it reaches its readers. */
export const TranslationApproved = defineAuditAction({
  action: 'languages.translation.approved',
  targetType: TRANSLATION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { status: auditField.enumOf(TRANSLATION_STATUSES) },
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    status: auditField.enumOf(TRANSLATION_STATUSES),
    version: auditField.integer(),
    author: auditField.optional(auditField.enumOf(AUTHOR_KINDS)),
    /** Set for a protected text of a mail, which is approved with a two-step code. */
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/**
 * A person looked at a text with the flag "Needs human review" and found its words right, so the flag is
 * gone (ADR-0068 decision 5). The text and its version stay.
 */
export const TranslationHumanReviewed = defineAuditAction({
  action: 'languages.translation.human-reviewed',
  targetType: TRANSLATION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    version: auditField.integer(),
  },
});

/**
 * The claim words of a release found a claim in a Reviewed text, so the system took it back: it waits
 * for a person again and English is shown. The history has a `rejudge` row of the same version.
 */
export const TranslationTakenBack = defineAuditAction({
  action: 'languages.translation.taken-back',
  targetType: TRANSLATION_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  before: { status: auditField.enumOf(TRANSLATION_STATUSES) },
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    status: auditField.enumOf(TRANSLATION_STATUSES),
    version: auditField.integer(),
    author: auditField.enumOf(AUTHOR_KINDS),
  },
});

/**
 * A release cut one text into several, so the system copied a piece of the translation `from` to this new row,
 * with its status, author and approver. The history rows of the new row are copies too, with the old times.
 */
export const TranslationCarriedOver = defineAuditAction({
  action: 'languages.translation.carried-over',
  targetType: TRANSLATION_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: {
    from: auditField.id(),
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    status: auditField.enumOf(TRANSLATION_STATUSES),
    author: auditField.enumOf(AUTHOR_KINDS),
  },
});

/**
 * A person approved AI drafts together, after reading `sample` of them: of one place (`kind`) or area, or
 * of the whole language (no `kind`). One row per unit of work; every text has its own `approve` row in the
 * history. The area's name is free text and not here. `waiting`: a second person approves them too.
 */
export const TranslationsApprovedInBulk = defineAuditAction({
  action: 'languages.translations.approved-in-bulk',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    kind: auditField.optional(auditField.enumOf(KEY_KINDS)),
    oneArea: auditField.optional(auditField.boolean()),
    approved: auditField.integer(),
    waiting: auditField.optional(auditField.integer()),
    doubtful: auditField.optional(auditField.integer()),
    sensitive: auditField.optional(auditField.integer()),
    sample: auditField.integer(),
    /** Set for the unit with the protected texts of the mails, which takes a two-step code. */
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/**
 * An admin downloaded the translation file of a language (the keys, the English and the texts so
 * far): of every place or one (`kind`), of all its areas or one, and which file of the part. The
 * area's name is free text and the file's contents are not for an audit row: neither is in it.
 */
export const TranslationsExported = defineAuditAction({
  action: 'languages.translations.exported',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    rows: auditField.integer(),
    kind: auditField.optional(auditField.enumOf(KEY_KINDS)),
    oneArea: auditField.optional(auditField.boolean()),
    /** Only the texts with the flag "Needs human review". */
    humanReview: auditField.optional(auditField.boolean()),
    part: auditField.optional(auditField.integer()),
  },
});

/**
 * An admin applied a translation file to a language. The counts only: each saved text has its own
 * `languages.translation.saved` row, and no text is in any audit row.
 */
export const TranslationsImported = defineAuditAction({
  action: 'languages.translations.imported',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    saved: auditField.integer(),
    refused: auditField.integer(),
    asDraft: auditField.boolean(),
    author: auditField.optional(auditField.enumOf(AUTHOR_KINDS)),
    /** The file had no Version column, so nothing told an old text from a new one. */
    withoutVersions: auditField.optional(auditField.boolean()),
  },
});

/**
 * The system stored AI texts that came with the release and made them live by the owner's order. One row per
 * unit of work; every text has its own rows in the history, which name the model and the order.
 */
export const TranslationsSeeded = defineAuditAction({
  action: 'languages.translations.seeded',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    kind: auditField.enumOf(KEY_KINDS),
    texts: auditField.integer(),
    sensitive: auditField.integer(),
  },
});

/** The audit target type of a staff preview; the target id is the preview row's id. */
export const LANGUAGE_PREVIEW_TARGET = 'languages.preview';

/**
 * An admin started a staff preview of a language on the buyer site (ADR-0057 decision 10) or in a
 * panel (`surface`; rows without it are the site's). The link token is never in the row.
 */
export const LanguagePreviewStarted = defineAuditAction({
  action: 'languages.preview.started',
  targetType: LANGUAGE_PREVIEW_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    lifetimeSeconds: auditField.integer(),
    surface: auditField.optional(auditField.enumOf(LANGUAGE_SURFACES)),
  },
});

/**
 * A lawyer's sign-off of one legal page's translation, as it was before ADR-0068 decision 7. Nothing
 * records it any more; it stays so that old rows can be read.
 */
export const LegalSignOffAdded = defineAuditAction({
  action: 'languages.legal-sign-off.added',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    page: auditField.enumOf(['terms', 'privacy', 'cookies']),
  },
});

/** The audit target type of the lawyer's sign-off of the Market's legal pages. */
export const SITE_LEGAL_SIGN_OFF_TARGET = 'languages.site-legal-sign-off';

/**
 * An admin recorded a lawyer's sign-off of the Market's legal pages, shown in English in every
 * language (ADR-0068 decision 7). The lawyer's name and the file are on the sign-off row, not in the
 * audit row (no free text).
 */
export const SiteLegalSignOffAdded = defineAuditAction({
  action: 'languages.site-legal-sign-off.added',
  targetType: SITE_LEGAL_SIGN_OFF_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { pages: auditField.listOf(auditField.enumOf(LEGAL_PAGES), LEGAL_PAGES.length) },
});

/** A native reviewer signed a language off, before or after it was published (build phase 10). */
export const NativeReviewSigned = defineAuditAction({
  action: 'languages.native-review.signed',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES) },
});

/** The fixed lists, as `FIXED_LISTS` of the platform names them; a new one does not compile until it is here. */
const FIXED_LIST_NAMES = [
  'categories',
  'attributes',
  'attribute-values',
  'tags',
  'certificates',
] as const;

/**
 * Names of the fixed lists (categories, attributes, values, tags, certificate types) got the flag "Needs
 * human review" in a language: by an admin for one list, or by a load of AI drafts (ADR-0068 decision 5).
 */
export const FixedTextsFlagged = defineAuditAction({
  action: 'languages.fixed-texts.flagged',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    /** None for a load, which can span lists. */
    list: auditField.optional(auditField.enumOf(FIXED_LIST_NAMES)),
    count: auditField.integer(),
  },
});

/** A person read the flagged names of one fixed list and found them right: the flags are gone. */
export const FixedTextsHumanReviewed = defineAuditAction({
  action: 'languages.fixed-texts.human-reviewed',
  targetType: MARKET_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    list: auditField.enumOf(FIXED_LIST_NAMES),
    count: auditField.integer(),
  },
});

/** The audit target type of a language on one panel; the target id is the panel row's id. */
export const PANEL_LANGUAGE_TARGET = 'languages.panel-language';

/**
 * An admin ticked (or took back) that they looked at a panel's pages in a language. By the system: the check
 * of the release did, and the panel's row names it.
 */
export const PanelLanguagePagesSeen = defineAuditAction({
  action: 'languages.panel-language.pages-seen',
  targetType: PANEL_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    surface: auditField.enumOf(PANEL_SURFACES),
    seen: auditField.boolean(),
    version: auditField.integer(),
    /** True: the check of a release ticked it, and no person did. */
    releaseCheck: auditField.optional(auditField.boolean()),
  },
});

/**
 * An admin published a language on a panel (with a fresh two-step code) or turned it off there. The system
 * only ever publishes one, by the owner's order.
 */
export const PanelLanguageStateChanged = defineAuditAction({
  action: 'languages.panel-language.state-changed',
  targetType: PANEL_LANGUAGE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  before: { state: auditField.enumOf(LANGUAGE_STATES) },
  after: {
    language: auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    surface: auditField.enumOf(PANEL_SURFACES),
    state: auditField.enumOf(LANGUAGE_STATES),
    version: auditField.integer(),
  },
});

/** The audit target type of a translator's scope; the target id is the translator's account id. */
export const TRANSLATOR_SCOPE_TARGET = 'languages.translator-scope';

const SCOPE_FIELDS = {
  languages: auditField.listOf(
    auditField.enumOf(SUPPORTED_LANGUAGE_CODES),
    SUPPORTED_LANGUAGE_CODES.length,
  ),
  surfaces: auditField.listOf(auditField.enumOf(LANGUAGE_SURFACES), LANGUAGE_SURFACES.length),
};

/** An admin set the languages and surfaces an account may translate; empty lists before: no scope. */
export const TranslatorScopeSet = defineAuditAction({
  action: 'languages.translator-scope.set',
  targetType: TRANSLATOR_SCOPE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: SCOPE_FIELDS,
  after: { ...SCOPE_FIELDS, version: auditField.integer() },
});

/** An admin took an account's scope away. */
export const TranslatorScopeRemoved = defineAuditAction({
  action: 'languages.translator-scope.removed',
  targetType: TRANSLATOR_SCOPE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: SCOPE_FIELDS,
  after: { version: auditField.integer() },
});

export const LANGUAGES_AUDIT_ACTIONS = [
  MarketLanguageAdded,
  MarketLanguageStateChanged,
  TranslationSaved,
  TranslationApproved,
  TranslationHumanReviewed,
  TranslationTakenBack,
  TranslationCarriedOver,
  TranslationsApprovedInBulk,
  TranslationsExported,
  TranslationsImported,
  TranslationsSeeded,
  LanguagePreviewStarted,
  LegalSignOffAdded,
  SiteLegalSignOffAdded,
  NativeReviewSigned,
  FixedTextsFlagged,
  FixedTextsHumanReviewed,
  PanelLanguagePagesSeen,
  PanelLanguageStateChanged,
  TranslatorScopeSet,
  TranslatorScopeRemoved,
] as const;
