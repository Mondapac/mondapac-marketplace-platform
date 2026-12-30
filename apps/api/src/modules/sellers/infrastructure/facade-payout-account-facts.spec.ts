import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FacadePayoutAccountFacts } from './facade-payout-account-facts';
import { LateBoundPayoutAccountFacts } from './late-bound-payout-account-facts';

const context = {} as CallContext;
const [A, B, C] = ['a', 'b', 'c'] as unknown as Id<'Seller'>[];
const PAID = Temporal.Instant.from('2027-01-01T00:00:00Z');

const reader = (standings: unknown, orders: unknown = ok(new Map([[B, PAID]]))) => {
  const firstPaidOrders = jest.fn(() => Promise.resolve(orders as never));
  const accountStandings = () => Promise.resolve(standings as never);
  return {
    firstPaidOrders,
    facts: new FacadePayoutAccountFacts({ accountStandings }, { firstPaidOrders }),
  };
};

describe('FacadePayoutAccountFacts', () => {
  it('asks for the orders only of sellers without an account', async () => {
    const standings = new Map([
      [A, 'present'],
      [B, 'missing'],
      [C, 'checking'],
    ]);
    const { facts, firstPaidOrders } = reader(ok(standings));
    expect(await facts.factsOf(context, [A!, B!, C!])).toEqual(
      new Map([
        [A, { standing: 'present', firstPaidAt: null }],
        [B, { standing: 'missing', firstPaidAt: PAID }],
        [C, { standing: 'checking', firstPaidAt: null }],
      ]),
    );
    expect(firstPaidOrders.mock.calls).toEqual([[context, [B, C]]]);
    firstPaidOrders.mockClear();
    await facts.factsOf(context, [A!]);
    expect(firstPaidOrders).not.toHaveBeenCalled();
  });

  it('throws on every fault: a seller is never taken for one without an account', async () => {
    const denied = err({ code: 'access.denied' });
    const missing = ok(new Map([[A, 'missing']]));
    await expect(reader(denied).facts.factsOf(context, [A!])).rejects.toThrow();
    await expect(reader(missing, denied).facts.factsOf(context, [A!])).rejects.toThrow();
    await expect(reader(ok(new Map())).facts.factsOf(context, [A!])).rejects.toThrow();
  });
});

describe('LateBoundPayoutAccountFacts', () => {
  it('throws until it is bound, and binds once', async () => {
    const late = new LateBoundPayoutAccountFacts();
    await expect(late.factsOf(context, [A!])).rejects.toThrow('not bound');
    const { facts } = reader(ok(new Map([[A, 'present']])));
    late.bind(facts);
    expect((await late.factsOf(context, [A!])).get(A!)).toMatchObject({ standing: 'present' });
    expect(() => late.bind(facts)).toThrow('already bound');
  });
});
