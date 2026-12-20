import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { invalid, type ValidationFailure } from './business-activity-views';

// Per-seller category exceptions (business activities v2 phase 4; FE-167): an admin opens a level 1
// or 2 category branch for one seller outside that seller's business activities. While it has not
// ended, `SellerCategoryScope` adds it (and every category below it) to the seller's scope.

/** Exceptions one seller may hold at a time (ended ones count until removed). */
export const SELLER_EXCEPTIONS_MAX = 20;
/** Categories one add may open. */
export const EXCEPTION_ADD_MAX = 10;
/** The reason is 1 to this many characters, trimmed. */
export const EXCEPTION_REASON_MAX = 300;
/** The end may be at most this many days ahead. */
export const EXCEPTION_END_MAX_DAYS = 730;

/** One stored exception. */
export interface SellerCategoryExceptionRecord {
  readonly id: Id<'SellerCategoryException'>;
  readonly sellerId: Id<'Seller'>;
  readonly categoryId: Id<'Category'>;
  readonly reason: string;
  /** Null: until removed. */
  readonly endsAt: Temporal.Instant | null;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

/** Whether an exception still counts at `now` (an end is exclusive). */
export const isLive = (
  record: Pick<SellerCategoryExceptionRecord, 'endsAt'>,
  now: Temporal.Instant,
): boolean => record.endsAt === null || Temporal.Instant.compare(record.endsAt, now) > 0;

/** What an add asks for, after parsing. */
export interface ExceptionAddRequest {
  readonly categoryIds: readonly Id<'Category'>[];
  readonly reason: string;
  readonly endsAt: Temporal.Instant | null;
}

/** A seller id from the path; anything else is not found. */
export function sellerIdOf(raw: unknown): Id<'Seller'> | null {
  const parsed = typeof raw === 'string' ? parseId<'Seller'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** An exception id from the path; anything else is not found. */
export function exceptionIdOf(raw: unknown): Id<'SellerCategoryException'> | null {
  const parsed = typeof raw === 'string' ? parseId<'SellerCategoryException'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** C0 and C1 control characters and the line breaks; a reason is one line of plain text. */
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

/**
 * Parses the body of an add: `categoryIds` (1 to {@link EXCEPTION_ADD_MAX} distinct UUIDs), `reason`
 * (1 to {@link EXCEPTION_REASON_MAX} characters after trimming, one line) and `endsAt` (optional: an
 * ISO 8601 instant with an offset, after `now` and at most {@link EXCEPTION_END_MAX_DAYS} days ahead;
 * null or absent = until removed). The caller has closed the body.
 */
export function parseExceptionAdd(
  body: Record<string, unknown>,
  now: Temporal.Instant,
): Result<ExceptionAddRequest, ValidationFailure> {
  const rawIds = body['categoryIds'];
  if (!Array.isArray(rawIds) || rawIds.length === 0) return invalid('categoryIds', 'required');
  if (rawIds.length > EXCEPTION_ADD_MAX) return invalid('categoryIds', 'too-many');
  const categoryIds: Id<'Category'>[] = [];
  for (const [index, raw] of rawIds.entries()) {
    const parsed = typeof raw === 'string' ? parseId<'Category'>(raw) : null;
    if (parsed === null || !parsed.ok) return invalid(`categoryIds.${index}`, 'format');
    if (categoryIds.includes(parsed.value)) return invalid(`categoryIds.${index}`, 'duplicate');
    categoryIds.push(parsed.value);
  }
  const rawReason = body['reason'];
  if (typeof rawReason !== 'string') return invalid('reason', 'required');
  const reason = rawReason.trim();
  if (reason.length === 0) return invalid('reason', 'required');
  if (reason.length > EXCEPTION_REASON_MAX) return invalid('reason', 'too-long');
  if (CONTROL.test(reason)) return invalid('reason', 'format');
  const rawEnd = body['endsAt'];
  let endsAt: Temporal.Instant | null = null;
  if (rawEnd !== undefined && rawEnd !== null) {
    if (typeof rawEnd !== 'string' || rawEnd.length > 40) return invalid('endsAt', 'format');
    try {
      endsAt = Temporal.Instant.from(rawEnd);
    } catch {
      return invalid('endsAt', 'format');
    }
    if (Temporal.Instant.compare(endsAt, now) <= 0) return invalid('endsAt', 'past');
    const latest = now.add({ hours: 24 * EXCEPTION_END_MAX_DAYS });
    if (Temporal.Instant.compare(endsAt, latest) > 0) return invalid('endsAt', 'too-far');
  }
  return ok({ categoryIds, reason, endsAt });
}
