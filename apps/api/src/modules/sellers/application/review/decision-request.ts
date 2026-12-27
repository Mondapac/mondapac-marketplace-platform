import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BusinessActivitiesChanged } from '../../domain/audit';
import type { DecisionIntentKind } from '../../domain/decision-intent';
import {
  checklistGuard,
  registerGuard,
  type RegisterGuardRefused,
} from '../../domain/review-check';
import {
  allActivityIds,
  parseActivityRequest,
  sameAssignment,
  type ActivityAssignment,
  type StoredActivityAssignment,
} from '../../domain/seller-business-activities';
import type { BusinessActivityChecklists } from '../ports/business-activity-directory';
import type { AccessUnavailable, SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { RegisterLookupPolicy } from '../ports/register-lookup-policy';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import type { ReviewCheckRepository } from '../ports/review-check.repository';
import type { SellerActivityRequestRepository } from '../ports/seller-activity-request.repository';
import type { AccessDecisionAnswer, SellerAccessDecider } from '../ports/seller-access-decider';
import type { ServiceAreas } from '../ports/seller-market-formats';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import { identityReadFailure } from '../ports/seller-account-directory';
import { firstPeriodIdOf, taxHoldOf } from '../tax-registration/tax-standing';
import {
  releaseDecision,
  settleDecision,
  type SettlementDependencies,
} from './decision-settlement';

// A reviewer's approve or reject of an onboarding revision (sellers design 3.1, 3.2, 6.2, 7.3;
// slice 7a-decide): two read-write units around one call into `identity`, made outside any unit
// (PP 3.1 row 5; ADR-0022 decision 4).

/** The request: the seller from the path, revision N from the body (AC 10), the reason for a reject. */
export interface ReviewDecisionInput {
  readonly sellerId?: unknown;
  readonly revisionId?: unknown;
  /** Reject only. Personal data for the seller: passed to `identity`, never kept or logged here. */
  readonly reason?: unknown;
  /**
   * Approve only (business activities v2, phase 5): the ids of the review checklist items the
   * reviewer ticked, every item of every activity the seller carries. Left out is none.
   */
  readonly checklistItemIds?: unknown;
  /**
   * Approve only: the activities the seller asked for, as the reviewer read them, when the seller
   * carries none yet: `{ mainActivityId, extraActivityIds }`. The approval then assigns them. Left
   * out, a seller that carries none is refused (`review.activity-required`).
   */
  readonly requestedActivities?: unknown;
}

/**
 * The answer: the decision recorded, or `in-progress` when `identity` did not answer in time (or
 * the answer could not be settled at once). Then the intent stays and the handler of
 * `identity`'s event or the reconciliation job settles it; the page reads the review again.
 */
export interface ReviewDecided {
  readonly decision: 'approved' | 'rejected' | 'in-progress';
  readonly revisionId: Id<'BusinessFileRevision'>;
}

/** Codes of `identity`'s refusal that pass through to the reviewer unchanged (identity design 8.6). */
const IDENTITY_REFUSALS = [
  'seller-access.wrong-state',
  'seller-access.owner-unverified',
  'seller-access.reason-required',
  'access.denied',
] as const;
type IdentityRefusal = (typeof IDENTITY_REFUSALS)[number];

export type ReviewDecisionFailure =
  | FileNotFound
  | AccessUnavailable
  | SellersUnavailable
  /** The request does not name the pending onboarding revision (AC 10, AC 22). */
  | { readonly code: 'review.not-current-revision' }
  /** Another decision on this file is in flight. */
  | { readonly code: 'file.decision-in-progress' }
  /** Another seller of the Market holds the identifier (AC 21). Never told to the seller. */
  | { readonly code: 'review.identifier-claimed' }
  /**
   * The seller carries no main business activity (ADR-0040 decision 4) and the request names no
   * set to assign, or one with an activity that is no longer active: set it, then approve.
   */
  | { readonly code: 'review.activity-required' }
  /**
   * Not every review checklist item of the seller's activities was ticked (ADR-0040 decision 4).
   * `missing` names the items left; the page reads the checklist again and asks for them.
   */
  | {
      readonly code: 'review.checklist-incomplete';
      readonly missing: readonly Id<'ActivityChecklistItem'>[];
    }
  /**
   * What the reviewer read is not so now: an item, the seller's activities, or the activities the
   * seller asked for.
   */
  | { readonly code: 'review.checklist-changed' }
  /**
   * An area change since the submission left the revision's postcode in no area (ADR-0060
   * decision 7): not approved; the reviewer rejects and the seller fixes the address.
   */
  | { readonly code: 'address.outside-service-area' }
  | RegisterGuardRefused
  /**
   * The official register gives another answer about the tax registration than the seller did
   * (ADR-0073 decision 3.3): an admin confirms the answer with evidence, or the reviewer asks the
   * seller for changes.
   */
  | { readonly code: 'review.tax-registration-differs' }
  | { readonly code: IdentityRefusal }
  /** The reason's length or characters (identity's HF13), or a missing or malformed field. */
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'conflict.stale' };

export interface ReviewDecisionDependencies extends SettlementDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accessReader: SellerAccessReader;
  readonly decider: SellerAccessDecider;
  readonly registerPolicy: RegisterLookupPolicy;
  readonly reviewChecks: ReviewCheckRepository;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly activityRequests: SellerActivityRequestRepository;
  readonly audit: AuditWriter;
  /** The review checklists of the seller's activities, from catalog (phase 5). */
  readonly activityChecklists: BusinessActivityChecklists;
  readonly areas: ServiceAreas;
  readonly serviceAreaLock: ServiceAreaSetLock;
}

/** The most checklist item ids an approval may name (10 activities of 10 items, with room). */
export const MAX_CHECKLIST_ITEM_IDS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the change log says of a set that an approval assigned. */
export const APPROVED_WITH_REQUEST_REASON = 'Asked for by the seller, applied at approval';

/** The largest reason passed on; `identity` applies its own rule (HF13) within it. */
export const MAX_REASON_LENGTH = 2000;

const logger = new Logger('SellersReviewDecision');

/** Parses the path and body ids; a malformed seller id is `file.not-found` (AC 1). */
function parsed(
  input: ReviewDecisionInput,
  kind: 'approve' | 'reject',
): Result<
  {
    sellerId: Id<'Seller'>;
    revisionId: Id<'BusinessFileRevision'>;
    reason: string;
    checklistItemIds: readonly Id<'ActivityChecklistItem'>[];
    requestedActivities: ActivityAssignment | null;
  },
  | FileNotFound
  | Extract<ReviewDecisionFailure, { code: 'validation.failed' }>
  | { readonly code: 'seller-access.reason-required' }
> {
  const seller = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (seller === null || !seller.ok) return err({ code: 'file.not-found' });
  const fields: { path: string; code: string }[] = [];
  const revision =
    typeof input.revisionId === 'string' ? parseId<'BusinessFileRevision'>(input.revisionId) : null;
  if (revision === null || !revision.ok) fields.push({ path: 'revisionId', code: 'format' });
  let reason = '';
  if (kind === 'reject') {
    if (typeof input.reason !== 'string') fields.push({ path: 'reason', code: 'type' });
    else if (input.reason.trim() === '') return err({ code: 'seller-access.reason-required' });
    else if ([...input.reason].length > MAX_REASON_LENGTH) {
      fields.push({ path: 'reason', code: 'length' });
    } else reason = input.reason;
  }
  const checklistItemIds: Id<'ActivityChecklistItem'>[] = [];
  const raw = input.checklistItemIds;
  if (raw !== undefined && raw !== null) {
    if (kind !== 'approve' || !Array.isArray(raw)) {
      fields.push({ path: 'checklistItemIds', code: 'type' });
    } else if (raw.length > MAX_CHECKLIST_ITEM_IDS) {
      fields.push({ path: 'checklistItemIds', code: 'length' });
    } else if (!raw.every((id): id is string => typeof id === 'string' && UUID.test(id))) {
      fields.push({ path: 'checklistItemIds', code: 'format' });
    } else {
      for (const id of new Set(raw.map((value: string) => value.toLowerCase()))) {
        checklistItemIds.push(id as Id<'ActivityChecklistItem'>);
      }
    }
  }
  let requestedActivities: ActivityAssignment | null = null;
  if (input.requestedActivities !== undefined && input.requestedActivities !== null) {
    if (kind !== 'approve') fields.push({ path: 'requestedActivities', code: 'type' });
    else {
      const named = parseActivityRequest(input.requestedActivities);
      if (named.ok) requestedActivities = named.value;
      else {
        for (const { path, code } of named.error) {
          fields.push({
            path: path === '' ? 'requestedActivities' : `requestedActivities.${path}`,
            code,
          });
        }
      }
    }
  }
  if (fields.length > 0 || revision === null || !revision.ok) {
    return err({ code: 'validation.failed', fields });
  }
  return ok({
    sellerId: seller.value,
    revisionId: revision.value,
    reason,
    checklistItemIds,
    requestedActivities,
  });
}

/**
 * The whole decision of design 7.3 for one seller:
 *
 * 1. `identity`'s state is read live: an unknown seller is `file.not-found`; only `pending` may
 *    be decided (`seller-access.wrong-state`), so no claim is taken for nothing;
 * 2. unit 1 locks the file (its version compare-and-set) and sets the intent, then checks, under
 *    that lock: revision N is the pending onboarding revision (`review.not-current-revision`), no
 *    other decision is in flight, and for an approval (which first takes the Market's area-set
 *    lock shared) that the revision's postcode still falls in an area (ADR-0060 decision 7,
 *    `address.outside-service-area`), the register guard of revision N (3.4, `registerGuard`) and
 *    the identifier claim (AC 21). A seller that carries no activities gets the ones it asked for,
 *    when the reviewer named exactly those. Any refusal here rolls the unit back; a refusal of
 *    `identity` in step 3 leaves the activities (and the ticks) for the next attempt;
 * 3. `identity` decides, outside any unit, under the reviewer's own context (double gate) and
 *    with `basisId` = N, within 30 seconds;
 * 4. unit 2 settles: the decision is recorded (`settleDecision`), or after a refusal the claim and
 *    the intent are released (`releaseDecision`) and `identity`'s code is answered. No answer in
 *    time: the intent stays for the event handler or the job, and the answer is `in-progress`.
 *
 * Nothing but ids and codes is logged; the reason never is.
 */
export async function decideOnRevision(
  deps: ReviewDecisionDependencies,
  context: CallContext,
  input: ReviewDecisionInput,
  kind: 'approve' | 'reject',
): Promise<Result<ReviewDecided, ReviewDecisionFailure>> {
  const request = parsed(input ?? {}, kind);
  if (!request.ok) return request;
  const { sellerId, revisionId, reason, checklistItemIds, requestedActivities } = request.value;
  const { market } = context;

  let access;
  try {
    access = await deps.accessReader.accessOf(context, sellerId);
  } catch (error) {
    return err(identityReadFailure(error));
  }
  if (access === null) return err({ code: 'file.not-found' });
  if (access !== 'pending') return err({ code: 'seller-access.wrong-state' });

  // Phase 5: the review checklist of the seller's activities, read before unit 1 (catalog opens a
  // unit of its own); unit 1 checks that the activities it was read for are still the seller's.
  let checklist: ChecklistBasis | null = null;
  if (kind === 'approve') {
    const basis = await checklistBasis(
      deps,
      context,
      sellerId,
      checklistItemIds,
      requestedActivities,
    );
    if (!basis.ok) return basis;
    checklist = basis.value;
  }

  const attemptId = deps.ids.next<'DecisionAttempt'>();
  const intentKind: DecisionIntentKind =
    kind === 'approve' ? 'approve-requested' : 'reject-requested';
  let begun;
  try {
    begun = await deps.unitOfWork.run<void, ReviewDecisionFailure>(market, () =>
      beginDecision(deps, context, sellerId, revisionId, intentKind, attemptId, checklist),
    );
  } catch (error) {
    return unavailable(context, 'begin-failed', error);
  }
  if (!begun.ok) return begun;

  let answer: AccessDecisionAnswer | null;
  try {
    answer =
      kind === 'approve'
        ? await deps.decider.approve(context, sellerId, revisionId)
        : await deps.decider.reject(context, sellerId, reason, revisionId);
  } catch (error) {
    // identity may or may not have decided: the intent stays for the handler or the job.
    logger.warn({
      msg: 'sellers.review-decision-unconfirmed',
      error: error instanceof Error ? error.name : 'unknown',
      sellerId,
      revisionId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    answer = null;
  }
  if (answer === null) return ok({ decision: 'in-progress', revisionId });

  if (answer.kind === 'decided') {
    const outcome = kind === 'approve' ? 'approved' : 'rejected';
    try {
      const differenceDays = await deps.taxControls.differenceDays(context);
      const { decisionId } = answer;
      const settled = await deps.unitOfWork.run(market, () =>
        settleDecision(
          deps,
          context,
          sellerId,
          revisionId,
          { outcome, decisionId },
          differenceDays,
        ),
      );
      // A lost race means another path settled (or is settling) the same decision.
      return ok({ decision: settled.ok ? outcome : 'in-progress', revisionId });
    } catch (error) {
      // identity has decided: the event handler or the job records it, so the answer is
      // in-progress, never a failure the reviewer would retry (Sajad).
      logger.error({
        msg: 'sellers.review-decision.settle-deferred',
        error: error instanceof Error ? error.name : 'unknown',
        sellerId,
        revisionId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return ok({ decision: 'in-progress', revisionId });
    }
  }
  try {
    const released = await deps.unitOfWork.run(market, () =>
      releaseDecision(deps, context, sellerId, revisionId, attemptId),
    );
    if (!released.ok) {
      logger.warn({
        msg: 'sellers.review-decision-release-deferred',
        sellerId,
        revisionId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
  } catch (error) {
    return unavailable(context, 'settle-failed', error);
  }
  return err(refusalOf(answer.code, answer.rule));
}

/** Unit 1 of 7.3: lock the file, check under the lock, take the claim, set the intent. */
async function beginDecision(
  deps: ReviewDecisionDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  revisionId: Id<'BusinessFileRevision'>,
  intentKind: DecisionIntentKind,
  attemptId: Id<'DecisionAttempt'>,
  checklist: ChecklistBasis | null,
): Promise<Result<void, ReviewDecisionFailure>> {
  const { market } = context;
  const { files, revisions, clock } = deps;
  // An approval reads the area of the revision's postcode below: the Market's area-set lock is
  // taken shared first, before any row, as every seller write does (ADR-0060 decision 7), so an
  // area change waits for this unit and this unit sees a committed change whole.
  if (intentKind === 'approve-requested') await deps.serviceAreaLock.lock(market, 'shared');
  const file = await files.findById(market, sellerId);
  if (file === null) return err({ code: 'file.not-found' });
  const now = clock.now();
  const begun = file.beginDecision({ kind: intentKind, attemptId, revisionId, since: now });
  if (!begun.ok) {
    return begun.error.code === 'file.decision-in-progress'
      ? err(begun.error)
      : err({ code: 'review.not-current-revision' });
  }
  // The row lock: from here no draft save, withdrawal or other decision of this file runs until
  // this unit ends, and what is read below is what the intent locks.
  if (!(await files.recordDecision(market, file, null))) return err({ code: 'conflict.stale' });

  const revision = await revisions.findById(market, sellerId, revisionId);
  if (revision === null || revision.status !== 'pending' || revision.kind !== 'onboarding') {
    return err({ code: 'review.not-current-revision' });
  }
  if (intentKind !== 'approve-requested') return ok(undefined);

  // ADR-0060 decision 7, sellers follow their postcode: the code stored on the revision is the
  // area at submission, and an area change since then moved the file (never the revision). A
  // postcode that now falls in no area (its area archived, or the postcode dropped from it) is not
  // approved into an area that no longer holds it; a postcode in another area is approved, the
  // file already carries that area. A revision written before the postcode existed is unchanged.
  if (revision.operatingPostcode !== null) {
    const area = await deps.areas.areaFor(market, revision.operatingPostcode);
    if (area === null) return err({ code: 'address.outside-service-area' });
  }

  // ADR-0040 decision 4: a seller is approved with a main business activity, or its category
  // picker stays empty. It is the set the seller carries (PUT sellers/admin/:sellerId/
  // business-activities), else the one it asked for, which this unit assigns below. The lock on
  // the seller's setting row keeps an admin change of the set out until this unit ends.
  if (!(await deps.businessActivities.lock(market, sellerId))) {
    return err({ code: 'file.not-found' });
  }
  const carried = await deps.businessActivities.find(market, [sellerId]);
  const assignment = carried.get(sellerId) ?? NO_ACTIVITIES;
  const apply = checklist?.apply ?? null;
  if (assignment.mainActivityId === null && apply === null) {
    return err({ code: 'review.activity-required' });
  }
  // The checklist was judged for these activities; another set (changed since) is a stale page.
  if (checklist === null || !sameAssignment(checklist.assignment, assignment)) {
    return err({ code: 'review.checklist-changed' });
  }
  // Named by the reviewer as the seller's request: it must still be, also when a refused attempt has
  // assigned it already.
  if (checklist.requested !== null) {
    const asked = await deps.activityRequests.find(market, sellerId);
    if (asked === null || !sameAssignment(asked, checklist.requested)) {
      return err({ code: 'review.checklist-changed' });
    }
  }

  const settings = deps.registerPolicy.settingsOf(market);
  const index = revision.identifierIndex;
  // Read also while the Market asks no register: a definite negative of before still refuses.
  const check = index === null ? null : await deps.registerChecks.find(market, sellerId, index);
  const manual = await deps.reviewChecks.findManualRegisterCheck(market, sellerId, revisionId);
  const guarded = registerGuard({
    hasIdentifier: index !== null,
    lookupMaxResultAgeDays: settings.kind === 'configured' ? settings.maxResultAgeDays : null,
    snapshot: revision.register,
    submittedAt: revision.createdAt,
    check,
    manual,
    now,
  });
  if (!guarded.ok) return guarded;
  const standing = await deps.taxRecords.standing(market, sellerId, firstPeriodIdOf(revision));
  if (taxHoldOf(revision, standing, check)) {
    return err({ code: 'review.tax-registration-differs' });
  }

  if (index !== null) {
    const claim = await deps.claims.take(market, { sellerId, revisionId, index, now });
    // Another seller holds the value (AC 21), or this seller still holds a claim on another value:
    // either way a person looks first.
    if (claim === 'held-by-other' || claim === 'seller-holds-another') {
      return err({ code: 'review.identifier-claimed' });
    }
  }
  const { actor } = context;
  if (apply !== null) {
    // The set names who assigned it: the reviewer (fail closed without an account).
    if (actor.kind !== 'authenticated') return err({ code: 'access.unavailable' });
    const by = actor.accountId;
    await deps.businessActivities.replace(market, sellerId, { ...apply, by, at: now });
    await deps.businessActivities.appendChange(market, {
      id: deps.ids.next<'SellerActivityChange'>(),
      sellerId,
      by,
      at: now,
      reason: APPROVED_WITH_REQUEST_REASON,
      before: assignment,
      after: apply,
    });
    await deps.audit.record(
      context,
      BusinessActivitiesChanged.entry(sellerId, {
        before: {
          mainActivityId: assignment.mainActivityId,
          extraActivityIds: assignment.extraActivityIds,
        },
        after: apply,
      }),
    );
  }
  if (checklist.itemIds.length > 0) {
    // Ticks name the reviewer; a caller without an account cannot stand behind them (fail closed).
    if (actor.kind !== 'authenticated') return err({ code: 'access.unavailable' });
    await deps.reviewChecks.recordChecklistTicks(market, sellerId, revisionId, {
      itemIds: checklist.itemIds,
      by: actor.accountId,
      at: now,
    });
  }
  return ok(undefined);
}

const NO_ACTIVITIES: StoredActivityAssignment = { mainActivityId: null, extraActivityIds: [] };

/** The seller's activities an approval's checklist was judged for, and the items ticked. */
interface ChecklistBasis {
  readonly assignment: StoredActivityAssignment;
  /** The set the seller asked for, which the approval assigns; null when the seller carries one. */
  readonly apply: ActivityAssignment | null;
  /** The set the reviewer named as the seller's request; null when none was named. */
  readonly requested: ActivityAssignment | null;
  readonly itemIds: readonly Id<'ActivityChecklistItem'>[];
}

/**
 * Reads the seller's activities (a read-only unit) and their review checklists (catalog, its own
 * unit), and judges the ticked items against them ({@link checklistGuard}). For a seller that
 * carries none they are the `requested` ones the reviewer named; each must be active, as in an
 * admin change. A seller that carries exactly the named ones needs nothing assigned (the retry of
 * an approval `identity` refused); one that carries another set means a stale page. With neither
 * it passes here: unit 1 refuses it (`review.activity-required`). Catalog
 * unavailable refuses the approval (fail closed).
 */
async function checklistBasis(
  deps: ReviewDecisionDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  given: readonly Id<'ActivityChecklistItem'>[],
  requested: ActivityAssignment | null,
): Promise<Result<ChecklistBasis, ReviewDecisionFailure>> {
  const { market } = context;
  let assignment: StoredActivityAssignment;
  try {
    const carried = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.businessActivities.find(market, [sellerId])),
      { readOnly: true },
    );
    assignment = (carried.ok ? carried.value.get(sellerId) : undefined) ?? NO_ACTIVITIES;
  } catch (error) {
    return unavailable(context, 'checklist-activities-failed', error);
  }
  const assigned = assignment.mainActivityId !== null;
  if (requested !== null && assigned && !sameAssignment(requested, assignment)) {
    return err({ code: 'review.checklist-changed' });
  }
  const apply = assigned ? null : requested;
  const activityIds = allActivityIds(apply ?? assignment);
  if (activityIds.length === 0) return ok({ assignment, apply: null, requested, itemIds: [] });
  const lists = await deps.activityChecklists.checklistsOf(context, activityIds);
  if (!lists.ok) return err({ code: 'access.unavailable' });
  if (apply !== null && !activityIds.every((id) => lists.value.get(id)?.active === true)) {
    return err({ code: 'review.activity-required' });
  }
  const required = activityIds.flatMap(
    (id) => lists.value.get(id)?.items.map((item) => item.id) ?? [],
  );
  const judged = checklistGuard(required, given);
  if (!judged.ok) return judged;
  return ok({ assignment, apply, requested, itemIds: required });
}

function refusalOf(code: string, rule: string | undefined): ReviewDecisionFailure {
  if ((IDENTITY_REFUSALS as readonly string[]).includes(code)) {
    return { code: code as IdentityRefusal };
  }
  if (code === 'seller.unknown') return { code: 'file.not-found' };
  if (code === 'validation.failed') {
    return { code: 'validation.failed', fields: [{ path: 'reason', code: rule ?? 'rejected' }] };
  }
  return { code: 'access.unavailable' };
}

function unavailable(context: CallContext, step: string, error: unknown) {
  logger.error({
    msg: `sellers.review-decision.${step}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'sellers.unavailable' } as const);
}

/** The outcome line of a decision request: ids and codes only, never the reason. */
export function logDecision(
  logger: Logger,
  name: string,
  context: CallContext,
  result: Result<ReviewDecided, ReviewDecisionFailure>,
): void {
  logger.log({
    msg: name,
    code: result.ok ? result.value.decision : result.error.code,
    revisionId: result.ok ? result.value.revisionId : undefined,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
