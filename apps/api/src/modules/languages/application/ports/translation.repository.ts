import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AiSource,
  FollowedMailText,
  KeyEdit,
  KeyFacts,
  KeyKind,
  KeySyncPlan,
  KeyState,
  TranslationListStatus,
  TranslationStatus,
} from '../../domain/translation';
import type {
  TranslationGroup,
  TranslationKeyRow,
  TranslationSelector,
  TranslationSort,
  TranslationViewCounts,
} from '../../domain/translation-list';
import type { LanguageSurface } from '../../domain/surfaces';

/** One translatable key of the Market's catalogue, with the English that is shown to readers now. */
export interface TranslationKeyRecord {
  readonly key: string;
  readonly kind: KeyKind;
  readonly english: string;
  readonly fingerprint: string;
  readonly state: KeyState;
  /** Set while an admin's text of a mail is in force; `english` is then the admin's. */
  readonly edit?: KeyEdit;
}

/** A key as a sync reads it: with the stored facts, null where none is stored yet. */
export interface CatalogueKey extends TranslationKeyRecord {
  readonly area: string | null;
  readonly claimWord: boolean | null;
}

/** One translation of one key into one language. No record means Missing. */
export interface TranslationRecord {
  readonly id: Id<'Translation'>;
  readonly language: string;
  readonly key: string;
  readonly text: string;
  readonly status: TranslationStatus;
  readonly englishFingerprint: string;
  readonly sensitive: boolean;
  readonly version: number;
  /** The person who wrote the text; null when a model did. */
  readonly authorAccountId: Id<'Account'> | null;
  /** Set exactly when no person is the author. */
  readonly ai: AiSource | null;
  readonly approvedByAccountId: Id<'Account'> | null;
  /** The owner's order that made an AI text of the release live; left out: none. */
  readonly approvedByOrder?: string | null;
  /** A specialist human translator still has to look at the text; it stops nothing. */
  readonly needsHumanReview: boolean;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** The insert-only row written with every save and approval. */
export interface TranslationRevision {
  readonly id: Id<'TranslationRevision'>;
  readonly translationId: Id<'Translation'>;
  readonly language: string;
  readonly key: string;
  readonly version: number;
  /**
   * `rejudge`: the system took a Reviewed text back, because the claim words of a release find a claim in
   * it. `follow`: a small fix of a mail's English kept the text, which follows the new English now.
   */
  readonly action: 'save' | 'approve' | 'rejudge' | 'follow';
  readonly text: string;
  readonly status: TranslationStatus;
  readonly englishFingerprint: string;
  readonly changedAt: Temporal.Instant;
  /** Null for an AI draft (then `ai` names its source), a `rejudge` and a `follow`, which no person did. */
  readonly changedBy: Id<'Account'> | null;
  /** Set for an `approve` by the owner's order; `changedBy` is null then. */
  readonly changedByOrder?: string | null;
  readonly ai: Pick<AiSource, 'model' | 'run'> | null;
}

/** A change of an existing translation, applied only while its version is `expectedVersion`. */
export interface TranslationChange {
  readonly id: Id<'Translation'>;
  readonly expectedVersion: number;
  readonly text: string;
  readonly status: TranslationStatus;
  readonly englishFingerprint: string;
  readonly sensitive: boolean;
  readonly authorAccountId: Id<'Account'> | null;
  readonly ai: AiSource | null;
  readonly approvedByAccountId: Id<'Account'> | null;
  /** Left out, like null: whatever order stood behind the text is gone. */
  readonly approvedByOrder?: string | null;
  /**
   * Named only by a change that decides the flag. Left out, the row keeps the one it has: "Mark as reviewed"
   * moves no version, so a flag read earlier may be out of date.
   */
  readonly needsHumanReview?: boolean;
  readonly at: Temporal.Instant;
}

export interface RecordedRelease {
  readonly release: number;
  readonly hash: string;
}

/** Where the Market's key catalogue stands. */
export interface KeySyncState {
  /** The release last synced to the end; null when there is none. */
  readonly recorded: RecordedRelease | null;
  /** The newest release whose sync has started and not ended; null when none is under way. */
  readonly syncing: number | null;
  /** The release whose claim words last judged every Reviewed text; null when none did yet. */
  readonly claimsJudged: number | null;
  /** How often a node of an older release than the catalogue's saved a text of the site. */
  readonly olderSaves: number;
}

export type StatusCounts = Readonly<Record<TranslationListStatus, number>>;

/** One page of the Translations list. `viewer` decides `mine` and `approvableByYou`. */
export interface TranslationGroupQuery {
  readonly language: string;
  readonly viewer: Id<'Account'>;
  /** The kinds the viewer may work on: no other key is listed or counted. */
  readonly kinds: readonly KeyKind[];
  readonly selector: TranslationSelector;
  readonly sort: TranslationSort;
  readonly direction: 'asc' | 'desc';
  readonly offset: number;
  /** 0 reads the counts alone. */
  readonly limit: number;
}

/** One page of the keys of a language, one row per key. */
export interface TranslationRowQuery {
  readonly language: string;
  readonly viewer: Id<'Account'>;
  /** The kinds the viewer may work on: no other key is listed or counted. */
  readonly kinds: readonly KeyKind[];
  /** Null: every status. */
  readonly statuses: readonly TranslationListStatus[] | null;
  /** The AI drafts too, beside the rows of `statuses`. */
  readonly aiDrafts?: boolean;
  readonly area: string | null;
  readonly mine: boolean;
  readonly search: string | null;
  /** By key, or the last saved first. */
  readonly sort: 'key' | 'updated';
  readonly offset: number;
  readonly limit: number;
}

/** The active keys of one kind and area: what one translator file can be asked for. */
export interface TranslationFilePart {
  readonly kind: KeyKind;
  /** Null for the keys whose area is not worked out yet. */
  readonly area: string | null;
  readonly texts: number;
}

/** An area of the site, the mails, the pages or a panel that holds AI drafts of a language. */
export interface AiDraftPart {
  readonly kind: KeyKind;
  readonly area: string;
  readonly texts: number;
}

/** One page of the AI drafts of a language, of some places or of one area. */
export interface AiDraftQuery {
  readonly language: string;
  readonly kinds: readonly KeyKind[];
  /** Null: every area. */
  readonly area: string | null;
  /** The last key of the page before; null for the first page. */
  readonly after: string | null;
  readonly limit: number;
}

/** One page of the Reviewed texts of a language. */
export interface ReviewedPageQuery {
  readonly language: string;
  readonly kinds: readonly KeyKind[];
  readonly after: string | null;
  readonly limit: number;
}

/** A key with the language's translation of it. */
export interface StoredText {
  readonly key: TranslationKeyRecord;
  readonly row: TranslationRecord;
}

/** A Reviewed text as a reader's catalogue holds it. */
export interface ReviewedText {
  readonly kind: KeyKind;
  readonly text: string;
  /** The fingerprint of the English it follows. */
  readonly englishFingerprint: string;
}

/** The rows of one translator file: active keys in key order, from `offset`. */
export interface TranslationFileQuery {
  readonly language: string;
  readonly kinds: readonly KeyKind[];
  readonly area: string | null;
  /** Only the texts with the flag "Needs human review". */
  readonly humanReview: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** A surface whose texts in a language changed: its readers load them again. */
export interface CatalogueChange {
  readonly language: string;
  readonly surface: LanguageSurface;
}

/** One active key with the language's translation of it, if there is one. */
export interface TranslationFileRow {
  readonly key: TranslationKeyRecord;
  readonly translation: {
    readonly text: string;
    readonly status: TranslationStatus;
    readonly aiDraft: boolean;
    readonly version: number;
  } | null;
}

/**
 * The translation store of one Market (`languages.translation_keys`, `translation_release`,
 * `translations`, `translation_revisions`, `catalogue_versions`), always scoped by the Market.
 * Every write runs in the caller's open read-write unit, with its revision row in the same unit.
 */
export interface TranslationRepository {
  /** Takes the Market's key-sync lock until the unit ends (a second sync waits and then sees the first). */
  lockKeySync(market: MarketContext): Promise<void>;
  recordedRelease(market: MarketContext): Promise<RecordedRelease | null>;
  /** The names of the active keys of a kind, in order. */
  activeKeyNames(market: MarketContext, kind: KeyKind): Promise<readonly string[]>;
  /**
   * The keys after `after` (null: from the first) in key order, at most `limit`: a sync reads the
   * whole catalogue in such pages.
   */
  cataloguePage(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly CatalogueKey[]>;
  /** The keys of these names. */
  catalogueKeys(market: MarketContext, keys: readonly string[]): Promise<readonly CatalogueKey[]>;
  /** Where the catalogue stands (read it under the lock). */
  syncState(market: MarketContext): Promise<KeySyncState>;
  /** Notes that a sync of `release` is under way. */
  startSync(market: MarketContext, release: number, at: Temporal.Instant): Promise<void>;
  /** Records the release and ends the sync under way. */
  recordRelease(
    market: MarketContext,
    release: RecordedRelease,
    at: Temporal.Instant,
  ): Promise<void>;
  /**
   * Notes that every Reviewed text was judged with the claim words of `release`, the recorded one; false,
   * and nothing noted, when a node of an older release saved a text since `olderSaves` was read.
   */
  recordClaimsJudged(market: MarketContext, release: number, olderSaves: number): Promise<boolean>;
  /**
   * A node of `release` saved or approved a text of the site. When the catalogue is, or is becoming, that
   * of a newer release: takes the note above back and counts the save, so that a run under way sees it.
   */
  noteOlderSave(market: MarketContext, release: number): Promise<void>;
  /**
   * The active keys of these kinds with a Reviewed text in the language, in key order from after the
   * key `after` (null: from the first), at most `limit`.
   */
  reviewedPage(market: MarketContext, query: ReviewedPageQuery): Promise<readonly StoredText[]>;
  /** Stores the facts of existing keys; nothing else of a key moves. */
  storeFacts(
    market: MarketContext,
    facts: readonly (KeyFacts & { readonly key: string })[],
  ): Promise<void>;
  /**
   * Applies a sync plan, whole or for one batch of keys: new keys inserted; a key with changed
   * English updated and its Draft, Reviewed and Needs-approval translations set to Changed; a
   * revived key active again with its Obsolete translations set to Changed; a removed key Obsolete
   * with its live translations set to Obsolete, and its edit ended. New, changed and revived keys get
   * their facts and are edited or not, as the plan says; of a `codeMoved` key only the code's English.
   * Nothing is deleted, and the recorded release stays. Answers the languages, and the surfaces
   * of them, whose Reviewed (reader-visible) texts were taken away.
   */
  applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    release: number,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]>;
  /** The last revision of the mail's text that its keys follow; null before the first. Read it under the lock. */
  followedMailText(market: MarketContext, mail: string): Promise<FollowedMailText | null>;
  recordMailText(
    market: MarketContext,
    mail: string,
    followed: FollowedMailText,
    at: Temporal.Instant,
  ): Promise<void>;
  /** The translations of these keys in every language, but for the Obsolete ones. */
  textsOfKeys(
    market: MarketContext,
    keys: readonly string[],
    languages: readonly string[],
  ): Promise<readonly TranslationRecord[]>;
  /** How many of these languages have a translation, not Obsolete, of an active key under `prefix`. */
  languagesWithTexts(
    market: MarketContext,
    prefix: string,
    languages: readonly string[],
  ): Promise<number>;
  /** The texts of the mails, by key and language, whose English changed since they were written. */
  changedMailTexts(
    market: MarketContext,
    languages: readonly string[],
  ): Promise<readonly { readonly key: string; readonly language: string }[]>;
  /** The keys whose name starts with `prefix`, of every kind and state (a page sync's view). */
  keysWithPrefix(market: MarketContext, prefix: string): Promise<readonly TranslationKeyRecord[]>;
  /**
   * Applies a page sync plan like {@link applySync} (inserted keys are `page` keys) without touching
   * the recorded release. Answers what lost a Reviewed text.
   */
  applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]>;
  findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null>;
  find(market: MarketContext, language: string, key: string): Promise<TranslationRecord | null>;
  /** The language's translations of these keys, in one read. */
  findMany(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<readonly TranslationRecord[]>;
  /** The words that AI drafts of these keys had, also those that another text replaced. */
  earlierAiTexts(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>>;
  /** The areas of these kinds that hold AI drafts of the language. Keys without an area are left out. */
  aiDraftParts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly AiDraftPart[]>;
  /** The AI drafts of active keys, in key order from after the key `after`. */
  aiDraftPage(
    market: MarketContext,
    query: AiDraftQuery,
  ): Promise<readonly { readonly key: TranslationKeyRecord; readonly row: TranslationRecord }[]>;
  /** The active keys of these kinds counted per kind and area. */
  fileParts(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<readonly TranslationFilePart[]>;
  /** The rows of one translator file, and how many active keys the choice holds. */
  fileRows(
    market: MarketContext,
    query: TranslationFileQuery,
  ): Promise<{ readonly rows: readonly TranslationFileRow[]; readonly total: number }>;
  /**
   * One page of the Translations list with the count of every view over the rows the filters keep,
   * in one statement. Needs a read-only unit, like the four reads below.
   */
  listGroups(
    market: MarketContext,
    query: TranslationGroupQuery,
  ): Promise<{
    readonly counts: TranslationViewCounts;
    readonly groups: readonly TranslationGroup[];
  }>;
  /** The rows of the list with these ids (their first keys), in id order. */
  groupsByIds(
    market: MarketContext,
    query: {
      readonly language: string;
      readonly viewer: Id<'Account'>;
      readonly kinds: readonly KeyKind[];
      readonly ids: readonly string[];
    },
  ): Promise<readonly TranslationGroup[]>;
  /** One page of keys, the rows the filters keep, and the counts per status without them. */
  listRows(
    market: MarketContext,
    query: TranslationRowQuery,
  ): Promise<{
    readonly rows: readonly TranslationKeyRow[];
    readonly total: number;
    readonly counts: StatusCounts;
  }>;
  /** The areas of the active keys of these kinds, and of those the language has a translation of. */
  areas(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly string[]>;
  /**
   * The active keys of these kinds, and per language the translations of them that are not
   * Obsolete, by status.
   */
  coverage(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<{
    readonly activeKeys: number;
    readonly byLanguage: ReadonlyMap<string, ReadonlyMap<TranslationStatus, number>>;
  }>;
  /**
   * Per language, how many of these keys have a Reviewed text that a second person approved, or an AI
   * text that the owner's order made live. A text that became Reviewed after one person's work has neither.
   */
  approvedCounts(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
  /**
   * Holds an active key whose English is still `fingerprint` until the unit ends, so that no sync
   * moves its English between this check and the save; false when it moved already.
   */
  holdKey(market: MarketContext, key: string, fingerprint: string): Promise<boolean>;
  /** Inserts a first translation; false when one exists already (nothing written). */
  insert(
    market: MarketContext,
    record: TranslationRecord,
    revision: TranslationRevision,
  ): Promise<boolean>;
  /**
   * Inserts the first texts of a language that come with the release, at version 2 with their history (the
   * model's draft, then the owner's order), in one statement each. The caller holds the keys
   * ({@link holdKeys}). A text that somebody saved meanwhile stays. Answers how many were written.
   */
  insertSeeded(
    market: MarketContext,
    texts: readonly {
      readonly record: TranslationRecord;
      readonly revisions: readonly TranslationRevision[];
    }[],
  ): Promise<number>;
  /**
   * {@link holdKey} for many keys at once: the names of those whose English is still the same. The caller
   * holds {@link lockKeySync}, so that no sync takes the same keys in another order.
   */
  holdKeys(
    market: MarketContext,
    keys: readonly { readonly key: string; readonly fingerprint: string }[],
  ): Promise<ReadonlySet<string>>;
  /** Changes a translation; false when its version moved (nothing written). */
  update(
    market: MarketContext,
    change: TranslationChange,
    revision: TranslationRevision,
  ): Promise<boolean>;
  /**
   * The Reviewed texts of a language for the active page keys under any of `prefixes`, by key:
   * what a buyer reads on that page (or in those showcases). A text not yet Reviewed has no entry
   * (the page shows its English).
   */
  pageTexts(
    market: MarketContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * Which of these active page keys have a Reviewed text in each of `languages`, by language (a
   * language with none may be absent).
   */
  reviewedPageKeys(
    market: MarketContext,
    languages: readonly string[],
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>>;
  /**
   * Takes the flag "Needs human review" off a text; false when it has none, or its version moved. The text
   * and its version stay, so it writes no revision.
   */
  markHumanReviewed(
    market: MarketContext,
    id: Id<'Translation'>,
    expectedVersion: number,
  ): Promise<boolean>;
  /** The active keys of these kinds whose text has the flag, per language; a language without one is left out. */
  humanReviewCounts(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<ReadonlyMap<string, number>>;
  /**
   * Every Reviewed translation of a language, by key, page and panel texts left out: what a buyer
   * site's catalogue holds.
   */
  reviewedTexts(
    market: MarketContext,
    language: string,
  ): Promise<ReadonlyMap<string, ReviewedText>>;
  /**
   * The text of every Reviewed translation of a panel in a language, by key; with `prefixes`, only the
   * keys that start with one of them. Private to the panel's users, but for the sign-in texts.
   */
  panelTexts(
    market: MarketContext,
    language: string,
    kind: 'admin' | 'seller',
    prefixes: readonly string[] | null,
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * The text of every saved translation of a language that is not Obsolete (Draft, Reviewed, Needs
   * approval, Changed), by key, of the kinds asked for: what a staff preview shows (ADR-0057 decision
   * 10). Never a buyer's or a panel user's.
   */
  previewTexts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * Notes that the language's texts on a surface changed: the first change after a quiet window moves the
   * version at once; changes inside the window only mark it pending, and the next read after the
   * window moves it once (a few changes made together make one version).
   */
  noteChange(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void>;
  /** The catalogue version after settling a pending change whose window has closed; 0 if none yet. */
  settleVersion(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number>;
}

export const TRANSLATION_REPOSITORY = Symbol('TRANSLATION_REPOSITORY');
