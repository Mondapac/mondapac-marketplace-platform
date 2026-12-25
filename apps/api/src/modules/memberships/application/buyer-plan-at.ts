import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BuyerPlanAt } from '../contracts/memberships.facade';
import { programsOf } from './member-evaluation';
import type { MembershipsDependencies } from './memberships-dependencies';

const until = (instant: Temporal.Instant | null, at: Temporal.Instant) =>
  instant !== null && Temporal.Instant.compare(instant, at) <= 0;

/**
 * The plan a buyer was on at a past moment, from the ways in that counted then: the highest one, else
 * the default plan. Of several buyer programs the oldest that is on answers. `unknown` while a plan
 * earned with orders had run out by then and was not reviewed yet: the review may renew it from that
 * very moment.
 */
export async function buyerPlanAt(
  deps: Pick<MembershipsDependencies, 'unitOfWork' | 'planBuilder' | 'members'>,
  market: MarketContext,
  memberId: Id<'Account'>,
  at: Temporal.Instant,
): Promise<BuyerPlanAt> {
  const read = await deps.unitOfWork.run<BuyerPlanAt, never>(
    market,
    async () => {
      const none = ok({ state: 'known', plan: null } as const);
      const open = (await programsOf(deps, market, 'buyer')).find(
        ({ program }) => program.status === 'on',
      );
      if (open === undefined) return none;
      const { program, plans } = open;
      const key = { programId: program.id, memberId };
      const { member } = await deps.members.state(market, key);
      if (until(member?.pause?.at ?? null, at)) return none;
      const begun = await deps.members.sourcesBegunBy(market, key, at);
      const review = begun.some(
        ({ kind, endsAt, endedAt }) => kind === 'orders' && endedAt === null && until(endsAt, at),
      );
      if (review) return ok({ state: 'unknown' } as const);
      const held = new Set(
        begun
          .filter(({ endsAt, endedAt }) => !until(endsAt, at) && !until(endedAt, at))
          .map(({ planId }) => planId),
      );
      const plan =
        plans.filter(({ id }) => held.has(id)).sort((a, b) => b.rank - a.rank)[0] ??
        plans.find(({ isDefault, retiredAt, live }) => isDefault && !retiredAt && live !== null);
      return plan === undefined
        ? none
        : ok({ state: 'known', plan: { id: plan.id, key: plan.key } } as const);
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  return read.value;
}
