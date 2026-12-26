import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// Money and count limits an admin changes with a date (plan for commission, payouts and money
// settings, PRs 6 and 7). Pure rules, shared by the modules that own such limits; each module keeps
// its own table, keys and page. A limit has a hard minimum and maximum in code and in the database, so no
// admin session can lift a guard altogether. A change in the risky direction starts 72 hours after
// the decision, any other one at once. A limit has one pending change at most.

/** What an amount counts, for the words of the panel. */
export type LimitUnit = 'money' | 'days' | 'months' | 'points' | 'bps' | 'count';

/** The direction of a change that waits; `none`: every change starts at once. */
export type RiskyDirection = 'raise' | 'lower' | 'any' | 'none';

export interface LimitDefinition<S extends string = string> {
  /** Lower case letters, digits and hyphens: it is part of the two-step code's subject. */
  readonly setting: S;
  readonly unit: LimitUnit;
  readonly min: bigint;
  readonly max: bigint;
  readonly waits: RiskyDirection;
  /** A change that waits also needs a second admin; the wait then counts from the approval. */
  readonly secondAdmin: boolean;
}

/** One stored change. A row that is not cancelled is in force, waits for its start or for approval. */
export interface LimitVersion<S extends string = string> {
  readonly id: Id<'LimitVersion'>;
  readonly setting: S;
  readonly amount: bigint;
  /** The amount in force when it was asked for: a later Market file cannot change what it replaced. */
  readonly amountBefore: bigint;
  /** The change it follows; null: the value of the Market file. */
  readonly supersedesId: Id<'LimitVersion'> | null;
  readonly reason: string;
  readonly requestedAt: Temporal.Instant;
  readonly requestedBy: Id<'Account'>;
  readonly needsApproval: boolean;
  readonly approvedAt: Temporal.Instant | null;
  readonly approvedBy: Id<'Account'> | null;
  /** Null until a second admin approved it. */
  readonly startsAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly cancelledBy: Id<'Account'> | null;
  readonly cancelReason: string | null;
}

/** The wait of a risky change, in hours; the `*_wait_check` CHECKs hold the same number. */
export const LIMIT_WAIT_HOURS = 72;
/** Nothing is cancelled in the last minute: a decision commits a little after it was checked. */
export const LIMIT_CANCEL_MARGIN_SECONDS = 60;
export const MIN_LIMIT_REASON = 10;
export const MAX_LIMIT_REASON = 500;

/** A stored row that no code could have written: the limit is unknown, never guessed. */
export class DamagedLimitError extends Error {
  override readonly name = 'DamagedLimitError';
}

const startedBy = (version: LimitVersion, now: Temporal.Instant): boolean =>
  version.startsAt !== null && Temporal.Instant.compare(version.startsAt, now) <= 0;

const liveOf = <S extends string>(versions: readonly LimitVersion<S>[], setting: S) =>
  versions.filter((version) => version.setting === setting && version.cancelledAt === null);

/**
 * The change in force at `now`, or null while the Market file applies. The changes of a limit are one
 * chain, so it is the started one that no other started one follows, whatever two clocks said.
 */
export function versionInForce<S extends string>(
  versions: readonly LimitVersion<S>[],
  setting: S,
  now: Temporal.Instant,
): LimitVersion<S> | null {
  const started = liveOf(versions, setting).filter((version) => startedBy(version, now));
  const followed = new Set(started.map(({ supersedesId }) => supersedesId));
  const [current, ...others] = started.filter(({ id }) => !followed.has(id));
  if (others.length > 0 || (current === undefined && started.length > 0)) {
    throw new DamagedLimitError(setting);
  }
  return current ?? null;
}

/** The change that waits for its start or for a second admin, or null. */
export function pendingVersion<S extends string>(
  versions: readonly LimitVersion<S>[],
  setting: S,
  now: Temporal.Instant,
): LimitVersion<S> | null {
  return liveOf(versions, setting).find((version) => !startedBy(version, now)) ?? null;
}

/** The amount in force: the stored change, else the Market file's. Throws on a damaged row. */
export function amountInForce<S extends string>(
  definition: LimitDefinition<S>,
  versions: readonly LimitVersion<S>[],
  fileAmount: bigint,
  now: Temporal.Instant,
): bigint {
  const version = versionInForce(versions, definition.setting, now);
  if (version === null) return fileAmount;
  if (version.amount < definition.min || version.amount > definition.max) {
    throw new DamagedLimitError(definition.setting);
  }
  return version.amount;
}

/** Whether a change from `from` to `to` is in the risky direction. */
export function isRisky(
  { waits }: Pick<LimitDefinition, 'waits'>,
  from: bigint,
  to: bigint,
): boolean {
  if (waits === 'none' || from === to) return false;
  return waits === 'any' || (waits === 'raise' ? to > from : to < from);
}

/** The start of a change decided at `decidedAt`. */
export const startOf = (decidedAt: Temporal.Instant, risky: boolean): Temporal.Instant =>
  risky ? decidedAt.add({ hours: LIMIT_WAIT_HOURS }) : decidedAt;

/** A change can be cancelled until a minute before its start, and at any time before its approval. */
export const isCancellable = (version: LimitVersion, now: Temporal.Instant): boolean =>
  version.cancelledAt === null &&
  (version.startsAt === null ||
    Temporal.Instant.compare(version.startsAt, now.add({ seconds: LIMIT_CANCEL_MARGIN_SECONDS })) >
      0);

/** What the two-step code of a new change is given for: the limit, the amount and what it follows. */
export const changeSubject = (
  setting: string,
  amount: bigint,
  followsId: Id<'LimitVersion'> | null,
): string => `${setting}:${amount}:${followsId ?? 'file'}`;

/** A whole amount as a request sends it: a string of digits, no sign, 18 digits at most. */
export const parseLimitAmount = (raw: unknown): bigint | null =>
  typeof raw === 'string' && /^(0|[1-9][0-9]{0,17})$/.test(raw) ? BigInt(raw) : null;

/** The trimmed reason; null when it is too short, too long or holds control characters. */
export function parseLimitReason(raw: unknown): string | null {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  // Characters, as the database counts them. Persian and other scripts write with the zero-width joiner
  // and non-joiner; nobody sees them, so they do not help a reason to be long enough.
  const visible = Array.from(reason.replace(/[\u200c\u200d]/gu, '')).length;
  const fits = visible >= MIN_LIMIT_REASON && Array.from(reason).length <= MAX_LIMIT_REASON;
  return fits && !/[^\P{C}\n\r\t\u200c\u200d]/u.test(reason) ? reason : null;
}
