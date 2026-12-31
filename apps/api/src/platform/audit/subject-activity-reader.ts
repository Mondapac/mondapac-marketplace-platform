import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

// The activity of one subject across modules (docs/design/domain/platform-audit.md 10, "The admin
// audit list across modules"; seller page v2 phase 9, the seller's Activity tab). The audit rows
// about one record (a seller) whatever module wrote them, read for a consumer that names the target
// types that are keyed by that record, and the types whose rows name it only inside a side. Platform code: it knows no module, so the
// consumer names the target types, and it returns ids, codes and field NAMES only. A side's values
// never leave this reader: no value, reason text, amount or id written in `before` or `after`
// reaches a caller.

/** Who acted, as stored. */
export const SUBJECT_ACTIVITY_ACTOR_TYPES = ['USER', 'SYSTEM', 'ANONYMOUS'] as const;
export type SubjectActivityActorType = (typeof SUBJECT_ACTIVITY_ACTOR_TYPES)[number];

/** One audit row of the subject: who, what and when, and the names of the fields it changed. */
export interface SubjectActivityRow {
  /** The audit row's id. */
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly actorType: SubjectActivityActorType;
  /** The account that acted, as stored (an admin's or a seller member's); null for the system. */
  readonly actorId: string | null;
  /** During impersonation: the account the actor acted as. */
  readonly actingAsId: string | null;
  /** The action code, `<module>.<subject>.<verb>`. */
  readonly action: string;
  readonly targetType: string;
  /**
   * The names of the side keys whose values differ between `before` and `after` (all keys of the
   * side that exists when only one does), sorted, without the scope's `ignoreKeys`. Names only.
   */
  readonly fields: readonly string[];
}

/** Which rows of one subject. */
export interface SubjectActivityScope {
  /**
   * 1 to {@link MAX_SUBJECT_TARGET_TYPES} target types whose target id is the subject's id. Each
   * must be declared by an action of the sealed catalogue (a typo is a programming error).
   */
  readonly targetTypes: readonly string[];
  /**
   * Up to {@link MAX_SUBJECT_SIDE_TYPES} more target types, whose rows belong to the subject when a
   * side names it as `sellerId`, `ownerSellerId` or `referringSellerId`; empty for none. No type
   * stands on both lists.
   */
  readonly sideTargetTypes: readonly string[];
  /** The subject's id (a UUID): the `target_id` of its own rows. */
  readonly targetId: string;
  /** Side keys that are never named as a changed field (versions, proofs, request ids). */
  readonly ignoreKeys: readonly string[];
}

/** The selector of a page: the scope narrowed by the list's filters. */
export interface SubjectActivityFilter extends SubjectActivityScope {
  /** A subset of the scope's types of both lists (an area filter), or null for all of them. */
  readonly onlyTargetTypes: readonly string[] | null;
  /** Null for every actor type. */
  readonly actorTypes: readonly SubjectActivityActorType[] | null;
  /**
   * Text matched inside the action code, case-insensitive: lower-case letters, digits, `.` and `-`
   * only, 1 to {@link MAX_SUBJECT_ACTION_TEXT} characters (the caller normalises the search box).
   */
  readonly actionText: string | null;
  /** At or after, and before; null for no bound. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
}

export const SUBJECT_ACTIVITY_SORTS = ['occurred', 'action'] as const;
export interface SubjectActivitySort {
  /** `occurred`: by time; `action`: by action code, then newest first. */
  readonly key: (typeof SUBJECT_ACTIVITY_SORTS)[number];
  readonly direction: 'asc' | 'desc';
}

export const MAX_SUBJECT_TARGET_TYPES = 16;
export const MAX_SUBJECT_SIDE_TYPES = 64;
export const MAX_SUBJECT_ACTION_TEXT = 80;
export const ACTION_TEXT = /^[a-z0-9.-]{1,80}$/;
/** The largest page or id list one read returns. */
export const MAX_SUBJECT_ACTIVITY_PAGE = 500;

/**
 * Reads the activity of one subject in the caller's open READ-ONLY unit (the raw read port, ADR-0030), in the
 * context's Market, bounded to `AUDIT_TIME_RANGE`. Bound for one consumer module through
 * `PersistenceModule.subjectActivityReaderFor('<module>')`, which accepts only the modules listed
 * in `SUBJECT_ACTIVITY_CONSUMERS`; the consumer's use case decides who may read, under its own
 * protected key. An invalid scope throws {@link SubjectActivityRefusedError} (a programming error,
 * never a caller's input: the use case validates its input first).
 */
export interface SubjectActivityReader {
  /** One page in the given order, from `offset`, at most `limit` rows. */
  page(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    offset: number,
    limit: number,
  ): Promise<readonly SubjectActivityRow[]>;
  /** How many rows the filter matches. */
  count(market: MarketContext, filter: SubjectActivityFilter): Promise<number>;
  /** The ids the filter matches in the given order, at most `max`. */
  ids(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    max: number,
  ): Promise<readonly string[]>;
  /** The rows of the scope among `ids` (an id that is not the subject's is simply absent). */
  byIds(
    market: MarketContext,
    scope: SubjectActivityScope,
    ids: readonly string[],
  ): Promise<readonly SubjectActivityRow[]>;
}

export type SubjectActivityRefusal =
  | 'catalogue-not-sealed'
  | 'target-types-invalid'
  | 'target-type-not-in-catalogue'
  | 'subject-invalid'
  | 'action-text-invalid'
  | 'window-invalid';

export class SubjectActivityRefusedError extends Error {
  override readonly name = 'SubjectActivityRefusedError';
  constructor(readonly reason: SubjectActivityRefusal) {
    super(`The subject activity reader refused: ${reason}`);
  }
}

/**
 * The modules that may bind a {@link SubjectActivityReader}: each reads the audit rows of other
 * modules about its own records, so each is added here in a reviewed change (security-tester).
 */
export const SUBJECT_ACTIVITY_CONSUMERS: readonly string[] = ['sellers'];

/** Nest token of a consumer's {@link SubjectActivityReader}; never exported by the module. */
export const SUBJECT_ACTIVITY_READER = Symbol('SUBJECT_ACTIVITY_READER');

/**
 * The names of the fields one row changed: the keys whose values differ between the sides (the
 * keys of the one side that exists when only one does), sorted, without `ignore`. Pure; names only.
 */
export function changedFieldNames(
  before: unknown,
  after: unknown,
  ignore: ReadonlySet<string>,
): readonly string[] {
  const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const left = record(before);
  const right = record(after);
  const keys = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
  const names: string[] = [];
  for (const key of keys) {
    if (ignore.has(key)) continue;
    if (left !== null && right !== null) {
      if (!(key in left) || !(key in right)) {
        names.push(key);
        continue;
      }
      if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) names.push(key);
      continue;
    }
    names.push(key);
  }
  return names.sort();
}
