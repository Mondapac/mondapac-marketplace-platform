import { err, ok, parsePlainText } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { RELAXATION_SUBJECTS } from './events';
import { assertSecondAdmin } from './type-revision';
import type { ExpertApproval } from './issuer';

// The registry rules of certification slice 12 (design 3.5, 3.6, 3.7, 7.6; H1): the fields of an
// issuer, the optional admin change reason, the type's status transitions and the closing of a
// pending relaxation proposal. Pure functions: the use cases bring the stored state, the actor's
// account id and the clock.

export const MAX_ISSUER_NAME_LENGTH = 200;
export const MAX_ACCREDITATION_NUMBER_LENGTH = 64;
export const MAX_EXPERT_CONFIRMED_BY_LENGTH = 120;
export const MAX_EXPERT_REFERENCE_LENGTH = 300;
/** Design 3.7 (Hadi's ruling): at most 500 characters, admin-written, no seller data. */
export const MAX_CHANGE_REASON_LENGTH = 500;

export type FieldAnswer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string };

/** The characters the database's S7 CHECK refuses, plus markup brackets (rendered inert anyway). */
const LINE_BREAK = /[\n\r\t\u2028\u2029]/u;
const MARKUP = /[<>]/u;

function textIn(
  value: unknown,
  max: number,
  options: { readonly optional: boolean; readonly multiline: boolean },
): FieldAnswer<string | null> {
  if (value === undefined || value === null) {
    return options.optional ? { ok: true, value: null } : { ok: false, code: 'required' };
  }
  if (typeof value !== 'string') return { ok: false, code: 'type' };
  const text = value.trim();
  if (text.length === 0) {
    return options.optional ? { ok: true, value: null } : { ok: false, code: 'required' };
  }
  if (Array.from(text).length > max) return { ok: false, code: 'too-long' };
  if (!parsePlainText(text).ok) return { ok: false, code: 'invalid-character' };
  if (!options.multiline && (LINE_BREAK.test(text) || MARKUP.test(text))) {
    return { ok: false, code: 'invalid-character' };
  }
  return { ok: true, value: text };
}

/** A public issuer name (data design 3.7): one trimmed line of 1 to 200 characters. */
export function issuerNameIn(value: unknown): FieldAnswer<string> {
  return textIn(value, MAX_ISSUER_NAME_LENGTH, {
    optional: false,
    multiline: false,
  }) as FieldAnswer<string>;
}

/**
 * The uniqueness key of an issuer name within its type (data design 3.7, D 16.1): NFKC, case
 * folded, inner whitespace collapsed, so two registry entries a seller cannot tell apart collide
 * on the unique index. NFKC again after folding, as the CHECK requires a normalised key.
 */
export function issuerNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

/** The optional public accreditation reference (data design 3.7): one line, 1 to 64 characters. */
export function accreditationNumberIn(value: unknown): FieldAnswer<string | null> {
  return textIn(value, MAX_ACCREDITATION_NUMBER_LENGTH, { optional: true, multiline: false });
}

/**
 * The expert approval reference of an issuer (brief s5, AC 19): who confirmed and a document or
 * note reference. Both required, one line each. It may name a person, so it is sealed under the
 * Market's platform key (CE7) and never logged.
 */
export function expertApprovalIn(
  value: unknown,
): { ok: true; value: ExpertApproval } | { ok: false; path: string; code: string } {
  if (value === undefined || value === null) return { ok: false, path: '', code: 'required' };
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, path: '', code: 'type' };
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'confirmedBy' && key !== 'reference') {
      return { ok: false, path: key.slice(0, 64), code: 'unknown-field' };
    }
  }
  const confirmedBy = textIn(record.confirmedBy, MAX_EXPERT_CONFIRMED_BY_LENGTH, {
    optional: false,
    multiline: false,
  });
  if (!confirmedBy.ok) return { ok: false, path: 'confirmedBy', code: confirmedBy.code };
  const reference = textIn(record.reference, MAX_EXPERT_REFERENCE_LENGTH, {
    optional: false,
    multiline: false,
  });
  if (!reference.ok) return { ok: false, path: 'reference', code: reference.code };
  return { ok: true, value: { confirmedBy: confirmedBy.value!, reference: reference.value! } };
}

/**
 * The optional change reason of a type revision or a reactivation (design 3.7, Q-C9): plain text
 * of at most 500 characters, line breaks allowed. Blank is "no reason". It is stored only as a
 * ciphertext under its own key (CE8) and never reaches an event, an audit row or a log.
 */
export function changeReasonIn(value: unknown): FieldAnswer<string | null> {
  return textIn(value, MAX_CHANGE_REASON_LENGTH, { optional: true, multiline: true });
}

/**
 * A type's status (CERT-03; FE-091). `active` and `inactive` are live: sellers, buyers and the
 * claim-text guard know the type. `proposed` is a new type waiting for a second admin, and
 * `rejected` and `withdrawn` close that proposal for good: no one outside the admin registry sees
 * those three, and their claim terms are not matched (new-type design 2, 5).
 */
export const TYPE_STATUSES = ['proposed', 'active', 'inactive', 'rejected', 'withdrawn'] as const;
export type TypeStatus = (typeof TYPE_STATUSES)[number];
export const LIVE_TYPE_STATUSES = ['active', 'inactive'] as const;
export type LiveTypeStatus = (typeof LIVE_TYPE_STATUSES)[number];

export function isLiveTypeStatus(status: string): status is LiveTypeStatus {
  return (LIVE_TYPE_STATUSES as readonly string[]).includes(status);
}

/** A rejected or withdrawn proposal of a new type: read-only for every admin. */
export function isClosedTypeStatus(status: TypeStatus): boolean {
  return status === 'rejected' || status === 'withdrawn';
}

export type TypeStatusProblem =
  { readonly code: 'type.already-inactive' } | { readonly code: 'type.already-active' };

/** The refusals of the new-type proposal (FE-091). */
export type TypeCreationProblem =
  { readonly code: 'type.not-proposed' } | { readonly code: 'type.proposal-closed' };

/**
 * The code of a new type (new-type design 5): the type code pattern (lowercase letters, digits and
 * hyphens, 2 to 32 characters, starting with a letter), and never one of the Market's seed codes
 * (`type.code-reserved`): those types carry reviewed seed content an admin must not replace. A code
 * already used, whatever its status, is the repository's `type.code-taken`.
 */
export function newTypeCodeIn(
  value: unknown,
  reservedCodes: readonly string[],
): FieldAnswer<string> | { readonly ok: false; readonly code: 'type.code-reserved' } {
  if (value === undefined || value === null || value === '') {
    return { ok: false, code: 'required' };
  }
  if (typeof value !== 'string') return { ok: false, code: 'type' };
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(value)) return { ok: false, code: 'format' };
  if (reservedCodes.includes(value)) return { ok: false, code: 'type.code-reserved' };
  return { ok: true, value };
}

/**
 * `proposed` → `active` when the pending `type-creation` proposal is approved (new-type design 2;
 * H1): by a second admin, or by its proposer while the Market allows one admin
 * ({@link approvalMode}). Answers how it was decided.
 */
export function approveTypeCreation(
  status: TypeStatus,
  proposal: ApprovableProposal,
  approverAccountId: string,
  rule: TypeApprovalRule,
): Result<DecisionMode, TypeCreationProblem | ProposalProblem> {
  if (isClosedTypeStatus(status)) return err({ code: 'type.proposal-closed' });
  if (status !== 'proposed') return err({ code: 'type.not-proposed' });
  return approvalMode(proposal, approverAccountId, rule);
}

/** `active` → `inactive` by `type.edit`, at once (design 3.6; CERT-03). */
export function deactivateType(status: TypeStatus): Result<TypeStatus, TypeStatusProblem> {
  return status === 'active' ? ok('inactive') : err({ code: 'type.already-inactive' });
}

/** Only an `inactive` type can be proposed for reactivation (design 3.6; H1). */
export function requestTypeReactivation(status: TypeStatus): Result<true, TypeStatusProblem> {
  return status === 'inactive' ? ok(true) : err({ code: 'type.already-active' });
}

export const PROPOSAL_STATES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'superseded',
] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/**
 * Every subject a proposal can have: the relaxations of the event's v1 enum, and a new type
 * proposed from the admin panel (FE-091), which a second admin approves. A type-creation proposal
 * publishes no `relaxation-proposed.v1` (its enum is a published contract; the event has no
 * consumer yet, and its mail consumer takes a v2 that adds the subject).
 */
export const PROPOSAL_SUBJECTS = [...RELAXATION_SUBJECTS, 'type-creation'] as const;
export type ProposalSubject = (typeof PROPOSAL_SUBJECTS)[number];

/** What the closing rules read of a stored proposal. */
export interface ProposalRecord {
  readonly state: ProposalState;
  readonly proposerAccountId: string;
}

export type ProposalAction = 'approve' | 'reject' | 'withdraw';

export type ProposalProblem =
  | { readonly code: 'review.proposal-closed' }
  | { readonly code: 'review.second-admin-required' }
  | { readonly code: 'review.proposer-cannot-reject' }
  | { readonly code: 'review.not-proposer' };

/**
 * Closes a pending proposal (design 7.6): `approve` by a second admin who is not the proposer
 * (H1, the rule of Q3 and AC 20; the denial is `review.second-admin-required`), `reject` by an
 * admin who is not the proposer, `withdraw` by the proposer only. A decided proposal is frozen
 * (the database trigger says the same).
 */
export function closeProposal(
  proposal: ProposalRecord,
  action: ProposalAction,
  actorAccountId: string,
): Result<'approved' | 'rejected' | 'withdrawn', ProposalProblem> {
  if (proposal.state !== 'pending') return err({ code: 'review.proposal-closed' });
  const second = assertSecondAdmin(proposal.proposerAccountId, actorAccountId);
  switch (action) {
    case 'approve':
      return second.ok ? ok('approved') : err({ code: 'review.second-admin-required' });
    case 'reject':
      return second.ok ? ok('rejected') : err({ code: 'review.proposer-cannot-reject' });
    case 'withdraw':
      return second.ok ? err({ code: 'review.not-proposer' }) : ok('withdrawn');
  }
}

/** How an approved proposal was decided: by another admin, or by its own proposer. */
export const DECISION_MODES = ['second-admin', 'single-admin'] as const;
export type DecisionMode = (typeof DECISION_MODES)[number];

/**
 * The only subjects a proposer may ever approve themselves (owner decision 24 Dec 2026): a new
 * type and the reactivation of a type. The CHECK `relaxation_proposals_single_admin_check` holds
 * the same list.
 */
export const SINGLE_ADMIN_SUBJECTS: readonly ProposalSubject[] = [
  'type-creation',
  'type-reactivation',
];

/**
 * The Market's rule "New certificate types need a second admin". A Market that never changed it
 * has {@link DEFAULT_TYPE_APPROVAL_RULE}: a second admin is needed.
 */
export interface TypeApprovalRule {
  readonly secondAdminRequired: boolean;
}
export const DEFAULT_TYPE_APPROVAL_RULE: TypeApprovalRule = Object.freeze({
  secondAdminRequired: true,
});

export interface ApprovableProposal extends ProposalRecord {
  readonly subject: ProposalSubject;
}

/**
 * Whether `approverAccountId` may approve the proposal, and how that decision counts. Another
 * admin always decides as `second-admin`. The proposer decides as `single-admin` only for
 * {@link SINGLE_ADMIN_SUBJECTS} and only while the Market's rule is off; {@link closeProposal}
 * stays the rule everywhere else (H1).
 */
export function approvalMode(
  proposal: ApprovableProposal,
  approverAccountId: string,
  rule: TypeApprovalRule,
): Result<DecisionMode, ProposalProblem> {
  const closed = closeProposal(proposal, 'approve', approverAccountId);
  if (closed.ok) return ok('second-admin');
  const own =
    closed.error.code === 'review.second-admin-required' &&
    approverAccountId !== '' &&
    approverAccountId === proposal.proposerAccountId;
  return own && !rule.secondAdminRequired && SINGLE_ADMIN_SUBJECTS.includes(proposal.subject)
    ? ok('single-admin')
    : closed;
}

/**
 * What a self-approval's two-step code is given for: this type, this proposal and the version of
 * it that was read. An edited proposal is a new row that starts at version 1 again, so the
 * proposal id is part of the name; without it a code would still open the edited text.
 */
export function selfApprovalSubject(proposal: {
  readonly id: string;
  readonly subjectId: string;
  readonly version: number;
}): string {
  return `${proposal.subjectId}:${proposal.id}:${proposal.version}`;
}

/**
 * `inactive` → `active` when the pending `type-reactivation` proposal is approved (design 3.6;
 * H1), by a second admin or by its proposer ({@link approvalMode}). Answers how it was decided.
 */
export function reactivateType(
  status: TypeStatus,
  proposal: ApprovableProposal,
  approverAccountId: string,
  rule: TypeApprovalRule,
): Result<DecisionMode, TypeStatusProblem | ProposalProblem> {
  if (status !== 'inactive') return err({ code: 'type.already-active' });
  return approvalMode(proposal, approverAccountId, rule);
}
