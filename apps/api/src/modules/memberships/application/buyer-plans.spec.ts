import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { MembersHarness, testId } from '../../../../test/support/members-harness';
import { MEMBERSHIPS_MEMBER_VIEW } from '../contracts/permissions';
import { GrantMember } from './use-cases/grant-member.use-case';
import { PauseMember } from './use-cases/pause-member.use-case';
import { CountBuyersOnPlans } from './use-cases/count-buyers-on-plans.use-case';
import { ReadBuyerPlanNames } from './use-cases/read-buyer-plan-names.use-case';
import { ReadBuyerPlans } from './use-cases/read-buyer-plans.use-case';
import { ReadBuyersOnPlan } from './use-cases/read-buyers-on-plan.use-case';

// What the admin Customers list reads about a page of customers: their stored plans, under the
// Members key, and the accounts on a plan for its filter.

describe.each([['AU'], ['ZZ']] as const)('the plans of customers in market %s', (code) => {
  let h: MembersHarness;
  let plain: Id<'Account'>;
  let given: Id<'Account'>;
  let paused: Id<'Account'>;

  beforeEach(async () => {
    h = new MembersHarness(code);
    await h.open();
    plain = await h.member(1);
    given = await h.member(2);
    await new GrantMember(h.gate, h.deps).execute(h.admin(), {
      memberId: given,
      planId: h.planId('gold'),
      until: '2026-12-31',
      reason: 'Goodwill',
    });
    paused = await h.member(3);
    await new PauseMember(h.gate, h.deps).execute(h.admin(), {
      memberId: paused,
      programId: h.programId(),
      paused: true,
      reason: 'Abuse',
    });
  });

  const plansOf = (accountIds: readonly Id<'Account'>[], context = h.admin()) =>
    new ReadBuyerPlans(h.gate, h.deps).execute(context, { accountIds });
  const onPlan = (planId: Id<'MembershipPlan'>, limit = 10, context = h.admin()) =>
    new ReadBuyersOnPlan(h.gate, h.deps).execute(context, { planId, limit });

  it('needs the key of the Members list', () => {
    for (const useCase of [ReadBuyerPlans, ReadBuyersOnPlan, CountBuyersOnPlans]) {
      expect(useCase.access.rule).toEqual({
        kind: 'permissions',
        allOf: [MEMBERSHIPS_MEMBER_VIEW.key],
      });
    }
  });

  it('answers the plan of each customer asked for, and nothing for one never evaluated', async () => {
    const stranger = h.customer(9);
    const read = await plansOf([plain, given, paused, stranger]);
    if (!read.ok) throw new Error(read.error.code);
    const programId = h.programId();
    expect(read.value.members).toHaveLength(3);
    expect(read.value.members).toEqual(
      expect.arrayContaining([
        { accountId: plain, programId, planId: h.planId('bronze'), paused: false },
        { accountId: given, programId, planId: h.planId('gold'), paused: false },
        { accountId: paused, programId, planId: null, paused: true },
      ]),
    );
    // Only the buyers' program: the sellers' plans are not a customer's.
    expect(read.value.programs.map(({ id }) => id)).toEqual([programId]);
    expect(read.value.programs[0]!.plans.map(({ id }) => id)).toContain(h.planId('gold'));
    expect(JSON.stringify(read.value)).not.toMatch(/Goodwill|Abuse|x\.test/);
  });

  it('answers the programs alone for no customers, and refuses more than 500', async () => {
    expect(await plansOf([])).toMatchObject({ ok: true, value: { members: [] } });
    const many = Array.from({ length: 501 }, (_, n) => testId<'Account'>(0x5000 + n));
    expect(await plansOf(many)).toMatchObject({ error: { code: 'batch.too-large', max: 500 } });
  });

  it('tells jobs which plans buyers may hear of: published, and open or held by somebody', async () => {
    const system = testCallContext(h.market, 'system');
    const names = async () => {
      const read = await new ReadBuyerPlanNames(h.gate, h.deps).execute(system, {});
      if (!read.ok || read.value === null) throw new Error('not read');
      return ['silver', 'gold'].map((key) => read.value!.get(h.planId(key)));
    };
    const [silver, gold] = ['Silver', 'Gold'].map((name) => ({ name, known: true }));
    expect(await names()).toEqual([silver, gold]);
    const list = h.deps.planBuilder.programsForPages.bind(h.deps.planBuilder);
    const off = jest
      .spyOn(h.deps.planBuilder, 'programsForPages')
      .mockImplementation(async (market) =>
        (await list(market)).map((program) => ({ ...program, status: 'off' as const })),
      );
    // One buyer was given Gold; nobody has Silver.
    expect(await names()).toEqual([{ ...silver, known: false }, gold]);
    off.mockRestore();
    const plans = h.deps.planBuilder.plansForPages.bind(h.deps.planBuilder);
    jest
      .spyOn(h.deps.planBuilder, 'plansForPages')
      .mockImplementation(async (...args) =>
        (await plans(...args)).map((plan) => ({ ...plan, draft: plan.live, live: null })),
      );
    expect(await names()).toMatchObject([{ known: false }, { known: false }]);
    expect(await new ReadBuyerPlanNames(h.gate, h.deps).execute(h.admin(), {})).toMatchObject({
      error: { code: 'access.denied' },
    });
  });

  it('names the accounts on a plan, and says when there are more', async () => {
    expect(await onPlan(h.planId('gold'))).toMatchObject({
      value: { accountIds: [given], more: false },
    });
    expect(await onPlan(testId<'MembershipPlan'>(0x77))).toMatchObject({
      value: { accountIds: [], more: false },
    });
    const other = await h.member(4);
    const first = await onPlan(h.planId('bronze'), 1);
    expect(first).toMatchObject({ value: { more: true } });
    expect(first.ok && [plain, other]).toContain(first.ok && first.value.accountIds[0]);
  });

  it('counts the customers on each plan, without paused ones and strangers', async () => {
    const count = (accountIds: readonly Id<'Account'>[]) =>
      new CountBuyersOnPlans(h.gate, h.deps).execute(h.admin(), { accountIds });
    const other = await h.member(4);
    const read = await count([plain, given, paused, other, h.customer(9)]);
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.map(({ name, members }) => [name, members])).toEqual([
      ['Bronze', 2],
      ['Gold', 1],
    ]);
    expect(new Set(read.value.map(({ programName }) => programName)).size).toBe(1);
    expect(await count([given])).toMatchObject({ value: [{ name: 'Gold', members: 1 }] });
    expect(await count([])).toMatchObject({ value: [] });
    // What a program that is off last gave is no level now.
    const list = h.deps.planBuilder.listPrograms.bind(h.deps.planBuilder);
    const off = jest
      .spyOn(h.deps.planBuilder, 'listPrograms')
      .mockImplementation(async (...args) =>
        (await list(...args)).map((program) => ({ ...program, status: 'off' as const })),
      );
    expect(await count([given])).toMatchObject({ value: [] });
    off.mockRestore();
    const many = Array.from({ length: 20_001 }, () => plain);
    expect(await count(many)).toMatchObject({ error: { code: 'batch.too-large', max: 20_000 } });
  });

  it('refuses anyone but an admin acting as themselves', async () => {
    const buyer = testCallContext(
      h.market,
      testAuthenticatedActor(h.market, {
        population: 'customer',
        accountId: plain,
        sellerId: null,
        sessionId: testId<'Session'>(0x61),
      }),
      'buyer-plans-abcd',
    );
    expect(await plansOf([plain], buyer)).toMatchObject({ error: { code: 'access.denied' } });
    expect(
      await new CountBuyersOnPlans(h.gate, h.deps).execute(buyer, { accountIds: [plain] }),
    ).toMatchObject({ error: { code: 'access.denied' } });
    expect(await onPlan(h.planId('gold'), 10, buyer)).toMatchObject({
      error: { code: 'access.denied' },
    });
  });
});
