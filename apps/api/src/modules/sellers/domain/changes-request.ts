import { err, ok, type Id, type Result, type Temporal } from '@mondapac/shared-kernel';
import { parseParagraphs } from './store-about';
import { sameTaxAnswer, type TaxAnswer } from './tax-answer';

// What a reviewer asks a seller to correct (ADR-0071 decision 1): parts of the application from a
// closed list, each with a prepared reason and, if wanted, a text. Codes only here; the words are the
// panels'. Neither a code nor its words may give a register value or say that another seller holds
// the business number: `not-confirmed` is the one answer for every such cause.

/** The parts a reviewer may mark, in the order of the form. */
export const CHANGE_PARTS = [
  'store-name',
  'business-name',
  'phone',
  'contact-email',
  'tax-registration',
  'activity',
  'address',
  'registered-address',
  'timezone',
  'identifier',
  'slug',
] as const;
export type ChangePart = (typeof CHANGE_PARTS)[number];

/** The prepared reasons. `other` says nothing on its own, so it needs a text. */
export const CHANGE_REASONS = [
  'incomplete',
  'incorrect',
  'unclear',
  'not-confirmed',
  'not-allowed',
  'other',
] as const;
export type ChangeReason = (typeof CHANGE_REASONS)[number];

/** The most characters of the reviewer's text on one part. */
export const CHANGE_NOTE_MAX_LENGTH = 500;

/** A reviewer's text under the seller's key (label `sellers.change-request.note`). */
export type SealedChangeNote = string & { readonly __sealed: 'change-note' };

/** One marked part as it is stored: the text is ciphertext. */
export interface SealedChangeMark {
  readonly part: ChangePart;
  readonly reason: ChangeReason;
  readonly note: SealedChangeNote | null;
}

/** A changes request on one submission, as it is stored. */
export interface ChangesRequest {
  readonly revisionId: Id<'BusinessFileRevision'>;
  readonly requestedByAccountId: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  /** In the order of {@link CHANGE_PARTS}. */
  readonly marks: readonly SealedChangeMark[];
}

/** One marked part as the reviewer sends it: the text is in clear. */
export interface ChangeMark {
  readonly part: ChangePart;
  readonly reason: ChangeReason;
  readonly note: string | null;
}

export interface ChangeMarkProblem {
  /** `changes`, `changes.0`, `changes.0.reason` ... */
  readonly path: string;
  readonly code:
    'required' | 'type' | 'length' | 'enum' | 'duplicate' | 'characters' | 'unknown-field';
}

/**
 * The business number takes `not-confirmed` only: any other reason beside a number the register
 * matched would tell the seller that somebody else holds it (Hassan 8; design 11.10).
 */
const reasonFits = (part: ChangePart | undefined, reason: ChangeReason): boolean =>
  part !== 'identifier' || reason === 'not-confirmed';

const MARK_KEYS = ['part', 'reason', 'note'];

/**
 * The marks of a request as sent, closed: 1 to 11 of them, each part once, codes of the closed lists,
 * and a text of at most {@link CHANGE_NOTE_MAX_LENGTH} characters of plain text, which `other` needs
 * and an empty one is none. Answered in the order of {@link CHANGE_PARTS}. A problem names the path
 * and the rule, never the value.
 */
export function parseChangeMarks(
  raw: unknown,
): Result<readonly ChangeMark[], readonly ChangeMarkProblem[]> {
  if (raw === undefined) return err([{ path: 'changes', code: 'required' }]);
  if (!Array.isArray(raw)) return err([{ path: 'changes', code: 'type' }]);
  if (raw.length < 1 || raw.length > CHANGE_PARTS.length) {
    return err([{ path: 'changes', code: 'length' }]);
  }
  const problems: ChangeMarkProblem[] = [];
  const marks = new Map<ChangePart, ChangeMark>();
  raw.forEach((item: unknown, at) => {
    const path = `changes.${at}`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      problems.push({ path, code: 'type' });
      return;
    }
    // Known keys only are named, so a problem never echoes what was sent.
    if (Object.keys(item).some((key) => !MARK_KEYS.includes(key))) {
      problems.push({ path, code: 'unknown-field' });
    }
    const given = item as { part?: unknown; reason?: unknown; note?: unknown };
    const part = CHANGE_PARTS.find((code) => code === given.part);
    const reason = CHANGE_REASONS.find((code) => code === given.reason);
    if (part === undefined) problems.push({ path: `${path}.part`, code: 'enum' });
    if (reason === undefined || !reasonFits(part, reason)) {
      problems.push({ path: `${path}.reason`, code: 'enum' });
    }
    const text = given.note ?? null;
    let note: string | null = null;
    if (text !== null) {
      if (typeof text !== 'string') {
        problems.push({ path: `${path}.note`, code: 'type' });
        return;
      }
      const parsed = parseParagraphs(text, CHANGE_NOTE_MAX_LENGTH);
      if (!parsed.ok) {
        problems.push({ path: `${path}.note`, code: parsed.error });
        return;
      }
      note = parsed.value === '' ? null : parsed.value;
    }
    if (part === undefined || reason === undefined) return;
    if (reason === 'other' && note === null) {
      problems.push({ path: `${path}.note`, code: 'required' });
    }
    if (marks.has(part)) problems.push({ path: `${path}.part`, code: 'duplicate' });
    marks.set(part, { part, reason, note });
  });
  if (problems.length > 0) return err(problems);
  return ok(CHANGE_PARTS.flatMap((part) => marks.get(part) ?? []));
}

/** Whether two requests ask for the same: the same parts with the same reasons and texts. */
export function sameChangeMarks(one: readonly ChangeMark[], two: readonly ChangeMark[]): boolean {
  return (
    one.length === two.length &&
    one.every((mark) =>
      two.some(
        (other) =>
          other.part === mark.part && other.reason === mark.reason && other.note === mark.note,
      ),
    )
  );
}

/** What a changes request can be about, as a submission had it or as the draft has it now. */
export interface AskedDetails {
  readonly storeName: string | null;
  readonly businessName: string | null;
  readonly phone: string | null;
  readonly contactEmail: string | null;
  readonly taxRegistration: TaxAnswer | null;
  readonly address: Readonly<Record<string, string>> | null;
  readonly registeredAddress: Readonly<Record<string, string>> | null;
  readonly operatingTimezone: string | null;
  /** The normalised business number. */
  readonly identifier: string | null;
}

/** What a submission does not record, judged where it is kept. */
export interface ChangedElsewhere {
  /** The seller chose its activities again after the request. */
  readonly activity: boolean;
  /** The draft has another slug than the one the submission holds. */
  readonly slug: boolean;
}

function sameAddress(
  one: Readonly<Record<string, string>> | null,
  two: Readonly<Record<string, string>> | null,
): boolean {
  if (one === null || two === null) return one === two;
  const keys = new Set([...Object.keys(one), ...Object.keys(two)]);
  // A field that is left out and an empty one are the same answer.
  return [...keys].every((key) => (one[key] ?? '') === (two[key] ?? ''));
}

/**
 * Whether the seller changed a marked part after it was asked to (sign-up 2.5). It says that the
 * value is another one, never that it is right: the reviewer decides that.
 */
export function partChanged(
  part: ChangePart,
  submitted: AskedDetails,
  draft: AskedDetails,
  elsewhere: ChangedElsewhere,
): boolean {
  switch (part) {
    case 'store-name':
      return submitted.storeName !== draft.storeName;
    case 'business-name':
      return submitted.businessName !== draft.businessName;
    case 'phone':
      return submitted.phone !== draft.phone;
    case 'contact-email':
      return submitted.contactEmail !== draft.contactEmail;
    case 'tax-registration':
      return !sameTaxAnswer(submitted.taxRegistration, draft.taxRegistration);
    case 'address':
      return !sameAddress(submitted.address, draft.address);
    case 'registered-address':
      return !sameAddress(submitted.registeredAddress, draft.registeredAddress);
    case 'timezone':
      return submitted.operatingTimezone !== draft.operatingTimezone;
    case 'identifier':
      return submitted.identifier !== draft.identifier;
    case 'activity':
      return elsewhere.activity;
    case 'slug':
      return elsewhere.slug;
  }
}
