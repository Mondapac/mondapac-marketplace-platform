import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  GivenPlanMonths,
  NamedPlan,
  PlanMonthsOrder,
  PlanMonthsRefusal,
} from '../contracts/memberships-rewards.facade';
import {
  audienceNow,
  decideMembership,
  monthsEnd,
  type Source,
} from '../domain/evaluation/decide-membership';
import type { CountingDependencies } from './counting/counting-dependencies';
import { removeBuyers } from './counting/counting-flow';
import {
  decide,
  programsOf,
  snapshotOf,
  writeDecision,
  type EvaluatedMember,
  type MemberSnapshot,
} from './member-evaluation';
import { planInForce, readMember } from './member-reads';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { SourceRecord } from './ports/members.repository';

// Months of a level taken with points (marketing plan section 10, rule R18; PR 6.3). They are a way in
// of their own, `points`, beside what the buyer earned by orders: the higher one applies, and when the
// months are over the earned level is what is left.
//
// Points must never be lost for nothing. So the months are not offered, and are refused for good, to a
// buyer who has this level or a higher one by any way in, also when that one ends sooner. A buyer who
// reaches the level by orders later keeps both; the months are not made longer for it.

const logger = new Logger('PlanMonths');

/** How often an order reads again after an evaluation wrote the member first. */
const ATTEMPTS = 4;

/**
 * The months count from the request, so what is given later than this would be too short for the
 * points: it is refused for good, and the points go back.
 */
const LATEST_HOURS = 48;

/**
 * How long one call may go on until it writes, however often it reads again. Loyalty asks again after
 * two minutes; a call that stalled must not give months after a later one refused them.
 */
const CALL_SECONDS = 20;

const between = (value: number, least: number, most: number): boolean =>
  Number.isInteger(value) && value >= least && value <= most;
/** The bounds of loyalty's own reward, checked again: this gives a level away. */
const isSound = ({ months, freeDeliveriesPerMonth }: PlanMonthsOrder): boolean =>
  between(months, 1, 12) &&
  (freeDeliveriesPerMonth === null || between(freeDeliveriesPerMonth, 0, 100));

const refuse = (code: string): Result<never, PlanMonthsRefusal> => err({ retry: false, code });
const unclear = (code: string): Result<never, PlanMonthsRefusal> => err({ retry: true, code });

type Standing = 'open' | 'plan-closed' | 'not-for-buyer' | 'paused' | 'has-as-much' | 'unknown';

/** Whether months of the plan would give the member anything now. */
function standingOf(
  { program, plans, input, purchases, decision }: EvaluatedMember,
  planId: Id<'MembershipPlan'>,
): Standing {
  const plan = input.plans.find((entry) => entry.id === planId);
  if (plan === undefined || plan.retired || plan.live === null || plan.isDefault) {
    return 'plan-closed';
  }
  if (program.status !== 'on' || !plans.some(({ id }) => id === planId)) return 'plan-closed';
  if (input.paused) return 'paused';
  const audience = audienceNow(plan, input.now, purchases);
  if (audience === 'not-met') return 'not-for-buyer';
  const { effective, uncertain } = decision;
  // A level that has run out stays until the purchases of its last days are known.
  const overdue =
    effective?.until != null && Temporal.Instant.compare(effective.until, input.now) <= 0;
  if (overdue) return 'unknown';
  const rank = input.plans.find((entry) => entry.id === effective?.planId)?.rank ?? 0;
  if (rank >= plan.rank) return 'has-as-much';
  return uncertain || audience === 'unknown' ? 'unknown' : 'open';
}

/** What the platform pays for waits for the tax adviser's answer (R12). */
const taxIsClear = (
  deps: Pick<MembershipsDependencies, 'marketFacts'>,
  context: CallContext,
): Promise<boolean> => deps.marketFacts.taxConfirmed(context);

/** For each plan, whether its months may be offered to the buyer now. A failure offers nothing. */
export async function planMonthsOffered(
  deps: MembershipsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  planIds: readonly Id<'MembershipPlan'>[],
): Promise<readonly boolean[]> {
  if (planIds.length === 0) return [];
  try {
    if (!(await taxIsClear(deps, context))) return planIds.map(() => false);
    const { programs } = await readMember(deps, context, { kind: 'buyer', accountId });
    return planIds.map((planId) =>
      programs.some((member) => standingOf(member, planId) === 'open'),
    );
  } catch {
    logger.warn({
      msg: 'memberships.plan-months-read-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return planIds.map(() => false);
  }
}

/**
 * How to name plans to the buyer: a public one of a club that is on, one whose months are offered to them, and the one they
 * are on. Any other is not spoken of. A failure names nothing.
 */
export async function planNamesFor(
  deps: MembershipsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  planIds: readonly Id<'MembershipPlan'>[],
): Promise<readonly NamedPlan[]> {
  if (planIds.length === 0) return [];
  try {
    const { programs } = await readMember(deps, context, { kind: 'buyer', accountId });
    return programs.flatMap((member) => {
      const inForce = planInForce(member);
      return member.plans.flatMap(({ id, live }) => {
        const presentation = live?.content.presentation;
        if (!planIds.includes(id) || !presentation) return [];
        const open =
          (member.program.status === 'on' && presentation.visibility === 'public') ||
          inForce?.plan.id === id ||
          standingOf(member, id) === 'open';
        return open ? [{ id, names: presentation.names, tone: presentation.tone }] : [];
      });
    });
  } catch {
    logger.warn({
      msg: 'memberships.plan-names-read-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return [];
  }
}

type Read =
  | { readonly made: SourceRecord }
  | { readonly made: null; readonly snapshot: MemberSnapshot | null };

/**
 * Gives the months of an order once. The redemption is looked up before anything else, so a repeat
 * gets the same answer whatever changed since. The account is looked at before the write and again
 * after it: the months of an account that was erased between the two are removed here. When this
 * process ends between the write and that second look, nothing removes them yet
 * (FE-20261225-points-months-erased-account).
 */
export async function givePlanMonths(
  deps: CountingDependencies,
  context: CallContext,
  order: PlanMonthsOrder,
): Promise<Result<GivenPlanMonths, PlanMonthsRefusal>> {
  const { market } = context;
  const { redemptionId, accountId } = order;
  const accountIs = async (): Promise<'there' | 'gone' | 'unavailable'> => {
    const existing = await deps.peers.accounts.existing(context, [accountId]);
    if (existing === 'unavailable') return existing;
    return existing.has(accountId) ? 'there' : 'gone';
  };
  /** The months are written; they stay only while the account does. */
  const given = async (sourceId: Id<'MembershipSource'>) => {
    const account = await accountIs();
    if (account === 'unavailable') return unclear('memberships.unavailable');
    if (account === 'there') return ok({ sourceId });
    await deps.unitOfWork.run(market, async () =>
      ok(await removeBuyers(deps, market, [accountId])),
    );
    return refuse('memberships.buyer-gone');
  };

  const deadline = deps.clock.now().add({ seconds: CALL_SECONDS });
  const isLate = () => Temporal.Instant.compare(deps.clock.now(), deadline) > 0;
  for (let attempt = 0; attempt < ATTEMPTS && !isLate(); attempt += 1) {
    const now = deps.clock.now();
    const read = await deps.unitOfWork.run<Read, never>(
      market,
      async () => {
        const made = await deps.members.sourceOfRedemption(market, redemptionId);
        if (made !== null) return ok({ made });
        const program = (await programsOf(deps, market, 'buyer')).find(({ plans }) =>
          plans.some((plan) => plan.id === order.planId),
        );
        const snapshot =
          program === undefined ? null : await snapshotOf(deps, market, program, accountId, now);
        // Looked up again: an earlier try of this redemption may have given the months since, and the
        // snapshot would then say that the buyer has the plan already.
        const since = await deps.members.sourceOfRedemption(market, redemptionId);
        return ok(since === null ? { made: null, snapshot } : { made: since });
      },
      { readOnly: true },
    );
    if (!read.ok) return unclear('memberships.unavailable');
    if (read.value.made !== null) {
      // The key of another buyer's months is a fault of the caller: never an answer about them.
      if (read.value.made.memberId !== accountId) {
        logger.error({
          msg: 'memberships.plan-months-wrong-buyer',
          redemptionId,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return unclear('memberships.wrong-buyer');
      }
      return given(read.value.made.id);
    }
    const { snapshot } = read.value;
    if (!isSound(order)) return refuse('validation.failed');
    const isClear = await taxIsClear(deps, context).catch(() => null);
    // A fault is no answer: points are never refused for good over it.
    if (isClear === null) return unclear('memberships.unavailable');
    if (!isClear) return refuse('memberships.tax-not-confirmed');
    if (Temporal.Instant.compare(now, order.requestedAt.add({ hours: LATEST_HOURS })) > 0) {
      return refuse('memberships.months-late');
    }
    if (snapshot === null) return refuse('memberships.plan-closed');
    const member = await decide(deps, market, snapshot);
    const standing = standingOf(member, order.planId);
    if (standing === 'unknown') return unclear('memberships.unavailable');
    if (standing !== 'open') return refuse(`memberships.${standing}`);
    const endsAt = monthsEnd(order.requestedAt, order.months, member.input.zone);
    const account = await accountIs();
    if (account === 'unavailable') return unclear('memberships.unavailable');
    if (account === 'gone') return refuse('memberships.buyer-gone');

    // The buyer keeps the version the points were paid for, as a level by orders does.
    const version = member.input.plans.find((plan) => plan.id === order.planId)!.live!;
    const record: SourceRecord = {
      id: deps.ids.next<'MembershipSource'>(),
      programId: member.program.id,
      memberId: accountId,
      planId: order.planId,
      planVersionId: version.id as Id<'MembershipPlanVersion'>,
      kind: 'points',
      startsAt: now,
      endsAt,
      reason: null,
      createdAt: now,
      createdBy: null,
      points: { redemptionId, freeDeliveriesPerMonth: order.freeDeliveriesPerMonth },
    };
    const source: Source = { ...record, version };
    const decision = decideMembership(
      { ...member.input, sources: [...member.input.sources, source] },
      member.purchases,
    );
    const written = await deps.unitOfWork.run<null, 'conflict'>(market, async () => {
      if (isLate()) return err('conflict');
      const saved = await writeDecision(
        deps,
        market,
        { programId: member.program.id, memberId: accountId },
        member.state,
        decision,
        { now, by: null, add: [record], activity: member.activity },
      );
      return saved ? ok(null) : err('conflict');
    });
    if (written.ok) return given(record.id);
  }
  return unclear('memberships.conflict');
}
