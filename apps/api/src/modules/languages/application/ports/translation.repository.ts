import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { KeySyncPlan, KeyState, TranslationStatus } from '../../domain/translation';

/** One translatable key of the Market's catalogue, with the English of the release that synced it. */
export interface TranslationKeyRecord {
  readonly key: string;
  readonly kind: 'site' | 'email' | 'page';
  readonly english: string;
  readonly fingerprint: string;
  readonly state: KeyState;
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
  readonly authorAccountId: Id<'Account'>;
  readonly approvedByAccountId: Id<'Account'> | null;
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
  readonly action: 'save' | 'approve';
  readonly text: string;
  readonly status: TranslationStatus;
  readonly englishFingerprint: string;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

/** A change of an existing translation, applied only while its version is `expectedVersion`. */
export interface TranslationChange {
  readonly id: Id<'Translation'>;
  readonly expectedVersion: number;
  readonly text: string;
  readonly status: TranslationStatus;
  readonly englishFingerprint: string;
  readonly sensitive: boolean;
  readonly authorAccountId: Id<'Account'>;
  readonly approvedByAccountId: Id<'Account'> | null;
  readonly at: Temporal.Instant;
}

export interface RecordedRelease {
  readonly release: number;
  readonly hash: string;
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
  keys(market: MarketContext): Promise<readonly TranslationKeyRecord[]>;
  /**
   * Applies a sync plan and records the release: new keys inserted; a key with changed English
   * updated and its Draft, Reviewed and Needs-approval translations set to Changed; a revived key
   * active again with its Obsolete translations set to Changed; a removed key Obsolete with its
   * live translations set to Obsolete. Nothing is deleted. Answers the languages whose Reviewed
   * (buyer-visible) texts were taken away.
   */
  applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    release: RecordedRelease,
    at: Temporal.Instant,
  ): Promise<readonly string[]>;
  /** The keys whose name starts with `prefix`, of every kind and state (a page sync's view). */
  keysWithPrefix(market: MarketContext, prefix: string): Promise<readonly TranslationKeyRecord[]>;
  /**
   * Applies a page sync plan like {@link applySync} (inserted keys are `page` keys) without touching
   * the recorded release. Answers the languages whose Reviewed texts were taken away.
   */
  applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly string[]>;
  findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null>;
  find(market: MarketContext, language: string, key: string): Promise<TranslationRecord | null>;
  /** Every translation of a language, whatever its status. */
  ofLanguage(market: MarketContext, language: string): Promise<readonly TranslationRecord[]>;
  /** Inserts a first translation; false when one exists already (nothing written). */
  insert(
    market: MarketContext,
    record: TranslationRecord,
    revision: TranslationRevision,
  ): Promise<boolean>;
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
   * The text of every Reviewed translation of a language, by key, page texts left out: what a
   * buyer site's catalogue holds.
   */
  reviewedTexts(market: MarketContext, language: string): Promise<ReadonlyMap<string, string>>;
  /**
   * The text of every saved translation of a language that is not Obsolete (Draft, Reviewed, Needs
   * approval, Changed), by key, page texts left out: what a staff preview shows (ADR-0057 decision 10). Never a buyer's.
   */
  previewTexts(market: MarketContext, language: string): Promise<ReadonlyMap<string, string>>;
  /**
   * Notes that the language's catalogue changed: the first change after a quiet window moves the
   * version at once; changes inside the window only mark it pending, and the next read after the
   * window moves it once (a few changes made together make one version).
   */
  noteChange(
    market: MarketContext,
    language: string,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void>;
  /** The catalogue version after settling a pending change whose window has closed; 0 if none yet. */
  settleVersion(
    market: MarketContext,
    language: string,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number>;
}

export const TRANSLATION_REPOSITORY = Symbol('TRANSLATION_REPOSITORY');
