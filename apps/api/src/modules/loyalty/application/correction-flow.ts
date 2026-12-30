import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  ApplyOutcome,
  ChangeReviewValues,
  RevertRequest,
} from '../../../platform/change-review/change-review';
import type { ConsumedStepUp } from '../../../platform/authz';
import { LOYALTY_POINTS_CORRECT_STEP_UP } from '../contracts/step-up';
import { monthOf } from '../domain/activities';
import { PointsCorrected, reasonCode } from '../domain/audit';
import {
  CORRECTION_REASONS,
  correctionNote,
  isCorrection,
  type CorrectionLimits,
  type CorrectionReason,
  type PointCorrection,
} from '../domain/corrections';
import { correctPoints as moveByHand, type PointsAccount } from '../domain/ledger';
import { keepPoints } from '../domain/points-life';
import { isUuid, type FieldIssue } from '../domain/rewards';
import { adminOf } from './caller';
import type { MembersDependencies, MembersFailure } from './members-dependencies';
import type { ProgramSettings } from './ports/loyalty-policy';
import { invalid, proofOf, spendProof } from './program-flow';
import { openForRequest } from './ports/loyalty-policy';

// Points an admin gives a buyer or takes by hand (marketing plan section 10; PR 6.6). Every change is
// a row of the ledger with a reason, spends a fresh two-step code, and is refused for the admin's own
// account. Over a limit of the Market it is not done: a second admin approves it in System requests.

const logger = new Logger('LoyaltyCorrections');

/** The area whose reviewers approve what goes over a limit: points are worth money. */
export const CORRECTION_REVIEW_AREA = 'money';
export const CORRECTION_SUBJECT_KIND = 'loyalty.points-correction';

export interface CorrectionInput {
  readonly accountId?: unknown;
  /** Whole points; below zero takes them. */
  readonly points?: unknown;
  readonly reason?: unknown;
  readonly note?: unknown;
  /** Made by the page for one press: sent again, it corrects nothing twice. */
  readonly requestKey?: unknown;
}

export interface CorrectionOutcome {
  /** Null while it waits for a second admin. */
  readonly correction: PointCorrection | null;
  /** The usable points now. */
  readonly available: bigint;
  /** Filed for a second admin: nothing was corrected yet. */
  readonly request: { readonly id: Id<'SystemRequest'>; readonly number: number } | null;
}

interface Asked {
  readonly points: number;
  readonly reason: CorrectionReason;
  readonly requestKey: string;
}

const reasonOf = (value: unknown) => CORRECTION_REASONS.find((reason) => reason === value) ?? null;
const accountIdOf = (value: unknown): Id<'Account'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Account'>(value) : null;
  return parsed?.ok === true ? parsed.value : null;
};

/** The settings while the program is open and corrections have limits. Asked before a unit. */
async function limitsOf(
  deps: Pick<MembersDependencies, 'policy'>,
  context: CallContext,
): Promise<Result<ProgramSettings & { readonly corrections: CorrectionLimits }, MembersFailure>> {
  if ((await openForRequest(deps, context)) === null) return err({ code: 'loyalty.disabled' });
  const settings = await deps.policy.inForce(context.market);
  const corrections = settings?.corrections ?? null;
  return settings === null || corrections === null
    ? err({ code: 'loyalty.unavailable' })
    : ok({ ...settings, corrections });
}

/** Refused outside the unit: identity answers in its own. */
async function correctable(
  deps: MembersDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<null, MembersFailure>> {
  const standing = await deps.people.standing(context, accountId);
  if (standing === 'other') return ok(null);
  return err({
    code:
      standing === 'own'
        ? 'loyalty.own-account'
        : standing === 'not-found'
          ? 'loyalty.member-not-found'
          : 'loyalty.unavailable',
  });
}

/** Writes a correction with its ledger row and audit row, under the account's lock. */
async function write(
  deps: MembersDependencies,
  context: CallContext,
  account: PointsAccount,
  correction: PointCorrection,
  proof: ConsumedStepUp | null,
): Promise<bigint> {
  const { market } = context;
  const moved = moveByHand(account, correction);
  await deps.corrections.add(market, correction);
  // Points given start the months again, or they could end the next day.
  const after =
    correction.points > 0 ? keepPoints(moved.account, correction.createdAt) : moved.account;
  await deps.points.saveMovement(market, after, moved.entries, correction.createdAt);
  await deps.audit.record(
    context,
    PointsCorrected.entry(account.accountId, {
      before: { available: Number(account.available) },
      after: {
        correctionId: correction.id,
        points: correction.points,
        available: Number(moved.account.available),
        reason: reasonCode(correction.reason),
        systemRequestId: correction.systemRequestId,
        ...(proof === null ? { stepUpSessionId: null, stepUpVerifiedAt: null } : proofOf(proof)),
      },
    }),
  );
  return moved.account.available;
}

/** Whether the correction stays within the buyer's and the admin's month; counts it into the latter. */
async function withinLimits(
  deps: MembersDependencies,
  market: MarketContext,
  limits: CorrectionLimits,
  {
    accountId,
    adminId,
    month,
    points,
  }: {
    readonly accountId: Id<'Account'>;
    readonly adminId: Id<'Account'>;
    readonly month: string;
    readonly points: number;
  },
): Promise<boolean> {
  const size = Math.abs(points);
  const used = await deps.corrections.usedForBuyer(market, accountId, month);
  return (
    used + size <= limits.buyerMonthPoints &&
    (await deps.corrections.takeFromMonth(market, adminId, month, size, limits.staffMonthPoints))
  );
}

/** Corrects a buyer's points, or files a request when that goes over a limit. */
export async function correctMemberPoints(
  deps: MembersDependencies,
  context: CallContext,
  input: CorrectionInput,
): Promise<Result<CorrectionOutcome, MembersFailure>> {
  const adminId = adminOf(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = await limitsOf(deps, context);
  if (!settings.ok) return settings;
  const { corrections: limits, timeZone } = settings.value;
  const fields: FieldIssue[] = [];
  const accountId = accountIdOf(input.accountId);
  if (accountId === null) fields.push({ path: 'accountId', code: 'format' });
  const points = isCorrection(input.points, limits.maxPoints) ? input.points : null;
  if (points === null) fields.push({ path: 'points', code: 'range' });
  const reason = reasonOf(input.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  const note = correctionNote(input.note);
  if (note === null) fields.push({ path: 'note', code: 'value' });
  const requestKey = isUuid(input.requestKey) ? input.requestKey : null;
  if (requestKey === null) fields.push({ path: 'requestKey', code: 'format' });
  if (
    accountId === null ||
    points === null ||
    reason === null ||
    note === null ||
    requestKey === null
  ) {
    return invalid(fields);
  }
  const person = await correctable(deps, context, accountId);
  if (!person.ok) return person;
  const asked: Asked = { points, reason, requestKey };
  const result = await deps.unitOfWork.run<CorrectionOutcome, MembersFailure>(market, async () => {
    const now = deps.clock.now();
    const account = await deps.points.lockAccount(market, accountId, { at: now });
    if (account === null) throw new Error('unreachable: the account was just made');
    if (account.closedAt !== null) return err({ code: 'loyalty.member-not-found' });
    const before = await deps.corrections.findByKey(market, accountId, requestKey);
    if (before !== null) {
      return before.points === points && before.reason === reason
        ? ok({ correction: before, available: account.available, request: null })
        : err({ code: 'idempotency.key-reused' });
    }
    if (points < 0 && account.available + BigInt(points) < 0n) {
      return err({ code: 'loyalty.not-enough-points' });
    }
    const proof = await spendProof(deps, context, LOYALTY_POINTS_CORRECT_STEP_UP);
    if (!proof.ok) return proof;
    const month = monthOf(now, timeZone);
    if (!(await withinLimits(deps, market, limits, { accountId, adminId, month, points }))) {
      return propose(deps, context, account, asked, note);
    }
    const correction: PointCorrection = {
      id: deps.ids.next<'LoyaltyPointCorrection'>(),
      accountId,
      ...asked,
      note,
      month,
      by: adminId,
      systemRequestId: null,
      createdAt: now,
    };
    const available = await write(deps, context, account, correction, proof.value);
    return ok({ correction, available, request: null });
  });
  logger.log({
    msg: 'loyalty.correct-points',
    outcome: result.ok ? (result.value.request === null ? 'done' : 'filed') : result.error.code,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

/** One request of a buyer waits at a time: the account is the subject. */
async function propose(
  deps: MembersDependencies,
  context: CallContext,
  { accountId, available }: PointsAccount,
  { points, reason, requestKey }: Asked,
  note: string,
): Promise<Result<CorrectionOutcome, MembersFailure>> {
  const proposed = await deps.proposer.proposeChange(context, {
    area: CORRECTION_REVIEW_AREA,
    subjectKind: CORRECTION_SUBJECT_KIND,
    subjectRef: accountId,
    before: { available: Number(available) },
    after: { action: 'correct', points, reason, requestKey },
    note,
    risk: 'high',
  });
  if (!proposed.ok) {
    const { error } = proposed;
    return error.code === 'system-requests.already-pending'
      ? err({ code: 'loyalty.correction-waiting', number: error.pendingNumber })
      : err(error);
  }
  // The Market reviews nothing in this area, so nobody can be the second person.
  if (proposed.value === null) return err({ code: 'loyalty.correction-limit' });
  const { id, number } = proposed.value;
  return ok({ correction: null, available, request: { id, number } });
}

/** What a request asks for, read again as strictly as a body; null: not one of ours. */
function filed({ subjectRef, after }: RevertRequest, max: number) {
  const { action, points, requestKey }: ChangeReviewValues = after;
  const accountId = accountIdOf(subjectRef);
  const reason = reasonOf(after.reason);
  if (action !== 'correct' || accountId === null || reason === null) return null;
  if (!isCorrection(points, max) || !isUuid(requestKey)) return null;
  return { accountId, points, reason, requestKey };
}

/** Asked before the unit of an approval opens; the admin who approves is somebody else again. */
export async function checkFiledCorrection(
  deps: MembersDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<boolean> {
  const settings = await limitsOf(deps, context);
  if (adminOf(context) === null || !settings.ok) return false;
  const asked = filed(request, settings.value.corrections.maxPoints);
  return asked !== null && (await correctable(deps, context, asked.accountId)).ok;
}

/**
 * Makes the correction a second admin approved, in the open unit of the approval. The balance may have
 * moved since it was filed; what counts is that the points are still there. It is in nobody's month.
 * `checkFiledCorrection` asked right before whether the program is open: the tax answer opens a unit of
 * its own, so it cannot be asked again in here.
 */
export async function applyFiledCorrection(
  deps: MembersDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<ApplyOutcome> {
  const adminId = adminOf(context);
  const { market } = context;
  const settings = await deps.policy.inForceInUnit(market);
  if (adminId === null || settings?.enabled !== true || settings.corrections === null) {
    return 'not-permitted';
  }
  const asked = filed(request, settings.corrections.maxPoints);
  if (asked === null) return 'gone';
  const now: Temporal.Instant = deps.clock.now();
  const account = await deps.points.lockAccount(market, asked.accountId, { at: now });
  if (account === null || account.closedAt !== null) return 'gone';
  if ((await deps.corrections.findByKey(market, asked.accountId, asked.requestKey)) !== null) {
    return 'changed-since';
  }
  if (asked.points < 0 && account.available + BigInt(asked.points) < 0n) return 'changed-since';
  const correction: PointCorrection = {
    id: deps.ids.next<'LoyaltyPointCorrection'>(),
    ...asked,
    // The request keeps it.
    note: null,
    month: monthOf(now, settings.timeZone),
    by: adminId,
    systemRequestId: request.requestId,
    createdAt: now,
  };
  await write(deps, context, account, correction, null);
  return 'applied';
}
