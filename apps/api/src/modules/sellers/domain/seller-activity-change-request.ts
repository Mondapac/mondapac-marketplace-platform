import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  ACTIVITY_CHANGE_REASON_MAX,
  parseActivityRequest,
  type ActivityAssignment,
  type ActivityFieldProblem,
  type StoredActivityAssignment,
} from './seller-business-activities';

// A change of business activities an approved seller asks for (business activities v2 phase 3;
// ADR-0040 decision 4). The seller names the whole wanted set (add, remove or change the main one
// are all a new set) and a short note; an admin approves it, which runs the admin change, or turns
// it down with a reason the seller reads. At most one open request per seller.

export const ACTIVITY_CHANGE_REQUEST_STATUSES = [
  'open',
  'approved',
  'turned-down',
  'withdrawn',
] as const;
export type ActivityChangeRequestStatus = (typeof ACTIVITY_CHANGE_REQUEST_STATUSES)[number];

/** The views of the admin Requests queue: one per status, and every request. */
export const ACTIVITY_REQUEST_VIEWS = [...ACTIVITY_CHANGE_REQUEST_STATUSES, 'all'] as const;
export type ActivityRequestView = (typeof ACTIVITY_REQUEST_VIEWS)[number];

/** The longest note of a seller's request. */
export const ACTIVITY_REQUEST_NOTE_MAX = 500;
/** The most requests one seller may make in 24 hours (a withdrawn one counts). */
export const ACTIVITY_REQUESTS_PER_DAY = 10;
/** The most requests one bulk decision takes. */
export const ACTIVITY_REQUEST_BULK_MAX = 50;
/** The default reason kept in the change log when an admin approves without one. */
export const APPROVED_REQUEST_LOG_REASON = 'Approved the seller request';

export interface ActivityChangeRequestRecord {
  readonly id: Id<'SellerActivityChangeRequest'>;
  readonly sellerId: Id<'Seller'>;
  readonly status: ActivityChangeRequestStatus;
  readonly version: number;
  readonly before: StoredActivityAssignment;
  readonly requested: ActivityAssignment;
  readonly note: string;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionReason: string | null;
}

export interface ActivityChangeRequestBody {
  readonly assignment: ActivityAssignment;
  readonly note: string;
}

/**
 * Control, format and separator characters other than a plain space and a line break. The joiners
 * U+200C and U+200D, which Persian and Arabic text needs, are allowed (as in an admin order note).
 */
const HIDDEN_OR_CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;
const JOINERS = /[\u200C\u200D]/g;

/** Reads a free text: trimmed, at most `max` characters, no hidden characters. */
function readText(
  value: unknown,
  path: string,
  max: number,
  required: boolean,
  fields: ActivityFieldProblem[],
): string | null {
  if (value === undefined || value === null) {
    if (required) fields.push({ path, code: 'required' });
    return required ? null : '';
  }
  if (typeof value !== 'string') {
    fields.push({ path, code: 'type' });
    return null;
  }
  const text = value.trim();
  if (text.length === 0) {
    if (required) fields.push({ path, code: 'required' });
    return required ? null : '';
  }
  if ([...text].length > max) {
    fields.push({ path, code: 'length' });
    return null;
  }
  // A note may hold line breaks and the joiners; nothing else hidden.
  if (HIDDEN_OR_CONTROL.test(text.replace(/[ \n]/g, '').replace(/\r/g, '').replace(JOINERS, ''))) {
    fields.push({ path, code: 'characters' });
    return null;
  }
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Reads the body of a seller's change request: a closed object with exactly one main activity, 0
 * to 9 distinct extras that do not repeat the main one, and an optional note of up to 500
 * characters (trimmed). Codes and field paths only; no value is echoed.
 */
export function parseChangeRequestBody(
  body: unknown,
): Result<ActivityChangeRequestBody, readonly ActivityFieldProblem[]> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err([{ path: '', code: 'type' }]);
  }
  const { note, ...rest } = body as Record<string, unknown>;
  const fields: ActivityFieldProblem[] = [];
  const assignment = parseActivityRequest(rest);
  if (!assignment.ok) fields.push(...assignment.error);
  const text = readText(note, 'note', ACTIVITY_REQUEST_NOTE_MAX, false, fields);
  if (fields.length > 0 || !assignment.ok || text === null) return err(fields);
  return ok({ assignment: assignment.value, note: text });
}

/**
 * Reads an admin's reason: required (1 to 300 characters) to turn a request down, optional to
 * approve. Null with no problem means "no reason given".
 */
export function parseDecisionReason(
  value: unknown,
  required: boolean,
  fields: ActivityFieldProblem[],
): string | null {
  const text = readText(value, 'reason', ACTIVITY_CHANGE_REASON_MAX, required, fields);
  if (text === null || text === '') return null;
  if (text.includes('\n')) {
    fields.push({ path: 'reason', code: 'characters' });
    return null;
  }
  return text;
}

/** Reads a version the page read: a positive whole number. */
export function parseVersion(value: unknown, fields: ActivityFieldProblem[]): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    fields.push({ path: 'version', code: value === undefined ? 'required' : 'format' });
    return null;
  }
  return value;
}

/** Reads a request id from the path; null when it is not one. */
export function parseRequestId(value: unknown): Id<'SellerActivityChangeRequest'> | null {
  if (typeof value !== 'string') return null;
  const parsed = parseId<'SellerActivityChangeRequest'>(value.trim().toLowerCase());
  return parsed.ok ? parsed.value : null;
}

/** The kind of change a request makes, for the list and the mails. */
export interface RequestedChangeSummary {
  readonly added: readonly Id<'BusinessActivity'>[];
  readonly removed: readonly Id<'BusinessActivity'>[];
  readonly mainChanged: boolean;
}

/** What the requested set adds and removes beside what the seller carried when asking. */
export function summariseChange(
  before: StoredActivityAssignment,
  requested: ActivityAssignment,
): RequestedChangeSummary {
  const had = new Set<Id<'BusinessActivity'>>(
    before.mainActivityId === null
      ? before.extraActivityIds
      : [before.mainActivityId, ...before.extraActivityIds],
  );
  const wants = new Set<Id<'BusinessActivity'>>([
    requested.mainActivityId,
    ...requested.extraActivityIds,
  ]);
  return {
    added: [...wants].filter((id) => !had.has(id)).sort(),
    removed: [...had].filter((id) => !wants.has(id)).sort(),
    mainChanged: before.mainActivityId !== requested.mainActivityId,
  };
}
