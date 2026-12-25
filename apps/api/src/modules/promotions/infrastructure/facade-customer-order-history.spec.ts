import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuthenticatedActor, CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { CustomersCheckoutFacade, CustomersReadFacade } from '../../customers';
import {
  FacadeCustomerGroupMembership,
  FacadeCustomerOrderHistory,
  FacadeExclusiveCustomers,
} from './facade-customer-order-history';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xa1);
const OTHER = id<'Account'>(0xa2);
const SELLER = id<'Seller'>(0x51);
const GROUP = id<'CustomerGroup'>(0x91);
const NOW = Temporal.Instant.from('2026-12-24T10:00:00Z');
const UNKNOWN = { known: false };

describe.each(['AU', 'ZZ'])('the customer facts of a quote in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (population: 'customer' | 'admin' | 'seller', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      'facts-0001-abcd',
    );
  const system = testCallContext(market, 'system', 'facts-0002-abcd');
  const anonymous = testCallContext(market, 'anonymous', 'facts-0003-abcd');
  const buyer = as('customer', BUYER);
  const actingAs: CallContext = {
    ...buyer,
    actor: { ...buyer.actor, actingAs: { adminAccountId: OTHER } } as unknown as AuthenticatedActor,
  };
  /** Callers that may not learn anything about the buyer. */
  const strangers: readonly (readonly [string, CallContext])[] = [
    ['another customer', as('customer', OTHER)],
    ['an admin', as('admin', BUYER)],
    ['a seller', as('seller', BUYER)],
    ['nobody signed in', anonymous],
    ['an acting-as session', actingAs],
  ];

  const isGroupMember = jest.fn();
  const isOwnGroupMember = jest.fn();
  const exclusiveSellerOf = jest.fn();
  const ownExclusiveSeller = jest.fn();
  const lastOrdersWithSellers = jest.fn();
  const ownLastOrdersWithSellers = jest.fn();
  const read = {
    lastOrdersWithSellers,
    ownLastOrdersWithSellers,
    isGroupMember,
    isOwnGroupMember,
    exclusiveSellerOf,
  } as unknown as CustomersReadFacade;
  const checkout = { ownExclusiveSeller } as unknown as CustomersCheckoutFacade;
  const membership = new FacadeCustomerGroupMembership(read);
  const history = new FacadeCustomerOrderHistory(read);
  const exclusive = new FacadeExclusiveCustomers(read, checkout);

  beforeEach(() => {
    jest.resetAllMocks();
    for (const ask of [isGroupMember, isOwnGroupMember])
      ask.mockResolvedValue(ok({ member: true }));
    for (const ask of [exclusiveSellerOf, ownExclusiveSeller]) {
      ask.mockResolvedValue(ok({ sellerId: SELLER, since: NOW }));
    }
  });

  it('asks the buyer’s own reads at checkout, with the buyer’s context unchanged', async () => {
    expect(await membership.isMember(buyer, GROUP, BUYER)).toEqual({ known: true, value: true });
    expect(isOwnGroupMember).toHaveBeenCalledWith(buyer, GROUP);
    expect(await exclusive.exclusiveSellerOf(buyer, BUYER, NOW)).toEqual({
      known: true,
      value: SELLER,
    });
    expect(ownExclusiveSeller).toHaveBeenCalledWith(buyer);
    expect(isGroupMember).not.toHaveBeenCalled();
    expect(exclusiveSellerOf).not.toHaveBeenCalled();
  });

  it('asks the system reads for the system actor', async () => {
    expect(await membership.isMember(system, GROUP, BUYER)).toEqual({ known: true, value: true });
    expect(isGroupMember).toHaveBeenCalledWith(system, GROUP, BUYER);
    await exclusive.exclusiveSellerOf(system, BUYER, NOW);
    expect(exclusiveSellerOf).toHaveBeenCalledWith(system, BUYER, NOW);
    expect(isOwnGroupMember).not.toHaveBeenCalled();
    expect(ownExclusiveSeller).not.toHaveBeenCalled();
  });

  it.each(strangers)('answers unknown to %s and asks customers nothing', async (_who, context) => {
    expect(await membership.isMember(context, GROUP, BUYER)).toEqual(UNKNOWN);
    expect(await exclusive.exclusiveSellerOf(context, BUYER, NOW)).toEqual(UNKNOWN);
    for (const ask of [isGroupMember, isOwnGroupMember, exclusiveSellerOf, ownExclusiveSeller]) {
      expect(ask).not.toHaveBeenCalled();
    }
  });

  it('keeps a refusal unknown, never "not a member"', async () => {
    isOwnGroupMember.mockResolvedValue(err({ code: 'customers.group-not-found' }));
    ownExclusiveSeller.mockResolvedValue(err({ code: 'customers.unavailable' }));
    expect(await membership.isMember(buyer, GROUP, BUYER)).toEqual(UNKNOWN);
    expect(await exclusive.exclusiveSellerOf(buyer, BUYER, NOW)).toEqual(UNKNOWN);
  });

  it('does not count an invitation recorded after the moment of the quote', async () => {
    ownExclusiveSeller.mockResolvedValue(
      ok({ sellerId: SELLER, since: NOW.add({ milliseconds: 1 }) }),
    );
    expect(await exclusive.exclusiveSellerOf(buyer, BUYER, NOW)).toEqual({
      known: true,
      value: null,
    });
  });

  it('reads the last order from each shop of the buyer, for the quote and at checkout', async () => {
    const answer = new Map([[SELLER, null]]);
    lastOrdersWithSellers.mockResolvedValue(ok(answer));
    ownLastOrdersWithSellers.mockResolvedValue(ok(answer));
    const known = { known: true, value: answer };
    expect(await history.lastOrdersWith(system, BUYER, [SELLER])).toEqual(known);
    expect(lastOrdersWithSellers).toHaveBeenCalledWith(system, BUYER, [SELLER]);
    expect(ownLastOrdersWithSellers).not.toHaveBeenCalled();
    expect(await history.lastOrdersWith(buyer, BUYER, [SELLER])).toEqual(known);
    expect(ownLastOrdersWithSellers).toHaveBeenCalledWith(buyer, [SELLER]);
  });

  it('keeps an unread shop history unknown, never "new here"', async () => {
    lastOrdersWithSellers.mockResolvedValue(err({ code: 'customers.unavailable' }));
    expect(await history.lastOrdersWith(system, BUYER, [SELLER])).toEqual(UNKNOWN);
    for (const [, context] of strangers) {
      expect(await history.lastOrdersWith(context, BUYER, [SELLER])).toEqual(UNKNOWN);
    }
    expect(ownLastOrdersWithSellers).not.toHaveBeenCalled();
  });
});
