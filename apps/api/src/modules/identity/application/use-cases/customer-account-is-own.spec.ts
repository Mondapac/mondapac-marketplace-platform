import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { AccountRepository } from '../ports/account.repository';
import { CustomerAccountIsOwn } from './customer-account-is-own.use-case';

// `customerAccountIsOwn` (marketing PR 1.4): whether a customer account is the asking admin's own.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa9);
const OWN = id<'Account'>(0xc1);
const OTHER = id<'Account'>(0xc2);

describe.each(TEST_MARKETS)('identity.customer-account-is-own in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let failing = false;
  const asked: [string, string, string][] = [];
  const accounts = {
    customerSharesAddressWithAdmin: (m: MarketContext, customer: string, admin: string) => {
      asked.push([m.marketId, customer, admin]);
      if (failing) return Promise.reject(new Error('database down'));
      return Promise.resolve(customer === OWN ? true : customer === OTHER ? false : null);
    },
  } as unknown as AccountRepository;
  const query = new CustomerAccountIsOwn(openGate(), {
    unitOfWork: new FakeUnitOfWork(),
    accounts,
  });
  const as = (population: 'customer' | 'seller' | 'admin', accountId: Id<'Account'>): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x100),
        sellerId: population === 'seller' ? id<'Seller'>(0x200) : null,
      }),
      'customer-account-is-own-01',
    );

  beforeEach(() => {
    failing = false;
    asked.length = 0;
  });

  it('compares the customer with the session admin, never with an admin of the input', async () => {
    const input = { accountId: OWN, adminId: OTHER };
    expect(await query.execute(as('admin', ADMIN), input)).toEqual({ ok: true, value: true });
    expect(await query.execute(as('admin', ADMIN), { accountId: OTHER })).toEqual({
      ok: true,
      value: false,
    });
    expect(asked).toEqual([
      [code, OWN, ADMIN],
      [code, OTHER, ADMIN],
    ]);
  });

  it('is unavailable, never "no", when the accounts cannot be compared', async () => {
    const unavailable = { ok: false, error: { code: 'access.unavailable' } };
    const admin = as('admin', ADMIN);
    expect(await query.execute(admin, { accountId: id<'Account'>(0xff) })).toEqual(unavailable);
    expect(await query.execute(admin, { accountId: 'nope' })).toEqual(unavailable);
    failing = true;
    expect(await query.execute(admin, { accountId: OTHER })).toEqual(unavailable);
  });

  it('refuses a customer, a seller, the system actor and an acting-as session, with no read', async () => {
    const admin = as('admin', ADMIN);
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
    for (const context of [
      as('customer', OWN),
      as('seller', OTHER),
      testCallContext(market, 'system', 'customer-account-is-own-02'),
      actingAs,
    ]) {
      expect(await query.execute(context, { accountId: OWN })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    expect(asked).toEqual([]);
  });
});
