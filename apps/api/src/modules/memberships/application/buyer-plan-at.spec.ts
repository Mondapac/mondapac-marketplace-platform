import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import type { SourceKind } from '../domain/evaluation/decide-membership';
import { buyerPlanAt } from './buyer-plan-at';
import type {
  PlanBuilderRepository,
  PlanDetail,
  ProgramRecord,
} from './ports/plan-builder.repository';
import { InMemoryMembers } from './testing/in-memory-members';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const day = (n: number) => Temporal.Instant.from('2026-11-01T00:00:00Z').add({ hours: 24 * n });
const BUYER = id<'Account'>(0xb1);
const CLUB = id<'MembershipProgram'>(0xc1);
const [MEMBER, SILVER, GOLD] = [1, 2, 3].map((n) => id<'MembershipPlan'>(n)) as [
  Id<'MembershipPlan'>,
  Id<'MembershipPlan'>,
  Id<'MembershipPlan'>,
];

describe.each(['AU', 'ZZ'])('the plan of a buyer at a past moment in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let members: InMemoryMembers;
  let status: ProgramRecord['status'];
  let sourceId: number;

  beforeEach(() => {
    members = new InMemoryMembers();
    status = 'on';
    sourceId = 0x100;
  });

  const plan = (planId: Id<'MembershipPlan'>, key: string, rank: number) =>
    ({
      id: planId,
      programId: CLUB,
      key,
      rank,
      isDefault: rank === 0,
      retiredAt: null,
      live: {},
    }) as unknown as PlanDetail;
  const planBuilder = {
    listPrograms: () =>
      Promise.resolve([
        { id: id(0xc0), audience: 'seller', status: 'on' },
        { id: CLUB, audience: 'buyer', status },
      ]),
    plansOf: () =>
      Promise.resolve([
        plan(MEMBER, 'member', 0),
        plan(SILVER, 'silver', 1),
        plan(GOLD, 'gold', 2),
      ]),
  } as unknown as PlanBuilderRepository;
  const planAt = (at: Temporal.Instant) =>
    buyerPlanAt({ unitOfWork: new FakeUnitOfWork(), planBuilder, members }, market, BUYER, at);
  const source = async (
    planId: Id<'MembershipPlan'>,
    from: number,
    to: number | null,
    kind: SourceKind = 'orders',
  ) => {
    const row = id<'MembershipSource'>((sourceId += 1));
    await members.addSource(market, {
      id: row,
      memberId: BUYER,
      programId: CLUB,
      planId,
      planVersionId: null,
      kind,
      startsAt: day(from),
      endsAt: to === null ? null : day(to),
      reason: null,
      createdAt: day(from),
      createdBy: null,
    });
    return row;
  };
  const known = (planId: Id<'MembershipPlan'>, key: string) => ({
    state: 'known',
    plan: { id: planId, key },
  });

  it('is the default plan for a buyer with no other, and none while the program is off', async () => {
    expect(await planAt(day(5))).toEqual(known(MEMBER, 'member'));
    status = 'draft' as ProgramRecord['status'];
    expect(await planAt(day(5))).toEqual({ state: 'known', plan: null });
  });

  it('is the highest plan that counted then, from its first instant and not at its last', async () => {
    await source(SILVER, 0, 60);
    await source(GOLD, 10, 20, 'admin');
    expect(await planAt(day(9))).toEqual(known(SILVER, 'silver'));
    expect(await planAt(day(10))).toEqual(known(GOLD, 'gold'));
    expect(await planAt(day(20))).toEqual(known(SILVER, 'silver'));
  });

  it('keeps the plan of the day when the member moved on before the order was looked at', async () => {
    const silver = await source(SILVER, 0, 30);
    await members.endSource(market, silver, day(12), 'replaced');
    await source(GOLD, 12, 40);
    expect(await planAt(day(11))).toEqual(known(SILVER, 'silver'));
    expect(await planAt(day(12))).toEqual(known(GOLD, 'gold'));
  });

  it('is unknown while a plan that had run out waits for its review, then what the review found', async () => {
    const silver = await source(SILVER, 0, 30);
    expect(await planAt(day(29))).toEqual(known(SILVER, 'silver'));
    expect(await planAt(day(31))).toEqual({ state: 'unknown' });
    await members.endSource(market, silver, day(30), 'renewed');
    await source(SILVER, 30, 60);
    expect(await planAt(day(31))).toEqual(known(SILVER, 'silver'));
  });

  it('is no plan from the moment an admin paused the buyer', async () => {
    await source(GOLD, 0, null, 'admin');
    await members.save(
      market,
      {
        memberId: BUYER,
        programId: CLUB,
        plan: null,
        pause: { at: day(8), by: id(0xad), reason: 'test' },
        activity: null,
        reviewAt: null,
        evaluatedAt: day(8),
        version: 1,
      },
      null,
    );
    expect(await planAt(day(7))).toEqual(known(GOLD, 'gold'));
    expect(await planAt(day(8))).toEqual({ state: 'known', plan: null });
  });
});
