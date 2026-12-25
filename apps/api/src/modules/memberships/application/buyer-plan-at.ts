import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BuyerPlanAt } from '../contracts/memberships.facade';
import {
  decide,
  programsOf,
  snapshotsFrom,
  type MemberSnapshot,
  type ProgramPlans,
} from './member-evaluation';
import { planInForce } from './member-reads';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { MemberState } from './ports/members.repository';

const until = (instant: Temporal.Instant | null, at: Temporal.Instant) =>
  instant !== null && Temporal.Instant.compare(instant, at) <= 0;

/** What was known of a buyer in a program at a past moment, inside a unit. */
async function stateAt(
  deps: MembershipsDependencies,
  market: MarketContext,
  { program }: ProgramPlans,
  memberId: Id<'Account'>,
  at: Temporal.Instant,
): Promise<MemberState> {
  const key = { programId: program.id, memberId };
  const { member } = await deps.members.state(market, key);
  const seenSince = member !== null && until(at, member.evaluatedAt);
  const begun = await deps.members.sourcesBegunBy(market, key, at);
  return {
    memberId,
    member:
      member !== null && !until(member.pause?.at ?? null, at) ? { ...member, pause: null } : member,
    sources: begun
      .filter(({ endedAt }) => !until(endedAt, at))
      // One that was ended later, or that an evaluation since then left open, counted then: without its
      // version no refund since takes it back.
      .map(({ endedAt, ...source }) =>
        endedAt === null && !seenSince ? source : { ...source, planVersionId: null },
      ),
  };
}

/**
 * The plan a buyer was on at a past moment: the evaluator's own rules, as `buyerLevel` applies them,
 * at that moment. So a level that was reached or renewed by then counts, also when no evaluation had
 * written it yet. The oldest program that gave a plan answers. `unknown` while the purchases that
 * decide it cannot be read: ask again later. A pause that was lifted since is not known here.
 */
export async function buyerPlanAt(
  deps: MembershipsDependencies,
  market: MarketContext,
  memberId: Id<'Account'>,
  at: Temporal.Instant,
): Promise<BuyerPlanAt> {
  const read = await deps.unitOfWork.run<readonly MemberSnapshot[], never>(
    market,
    async () => {
      const snapshots: MemberSnapshot[] = [];
      for (const program of await programsOf(deps, market, 'buyer')) {
        const state = await stateAt(deps, market, program, memberId, at);
        snapshots.push(...(await snapshotsFrom(deps, market, program, [state], at)));
      }
      return ok(snapshots);
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  for (const snapshot of read.value) {
    const member = await decide(deps, market, snapshot);
    if (member.decision.uncertain) return { state: 'unknown' };
    const then = planInForce(member);
    if (then === null) continue;
    // A level that had run out and could not be reviewed: the review may end it from that moment.
    if (until(then.effective.until, at)) return { state: 'unknown' };
    return { state: 'known', plan: { id: then.plan.id, key: then.plan.key } };
  }
  return { state: 'known', plan: null };
}
