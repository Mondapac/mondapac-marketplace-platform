import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { CustomerNameOf } from './customer-name-of.use-case';

const accountId = (() => {
  const parsed = parseId('01990000-0000-7000-8000-0000000000a1');
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'Account'>;
})();

describe.each([['AU'], ['ZZ']] as const)('identity.customer-name-of in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const query = (account: unknown) =>
    new CustomerNameOf(openGate(), {
      unitOfWork: new FakeUnitOfWork(),
      accounts: {
        findById: (at: unknown, id: unknown) =>
          Promise.resolve(at === market && id === accountId ? account : null),
      } as never,
    });
  const read = (account: unknown) =>
    query(account).execute(testCallContext(market, 'system'), { accountId });

  it('answers the name on a customer account only', async () => {
    const state = { population: 'customer', displayName: 'Maryam Rahimi' };
    expect(await read({ state })).toEqual({ ok: true, value: 'Maryam Rahimi' });
    const nothing = { ok: true, value: null };
    expect(await read({ state: { ...state, displayName: null } })).toEqual(nothing);
    expect(await read({ state: { ...state, population: 'admin' } })).toEqual(nothing);
    expect(await read(null)).toEqual(nothing);
  });

  it('refuses a customer, a seller, an admin and an anonymous caller', async () => {
    await expectSystemOnly(code, (context) =>
      query(undefined).execute(context, { accountId }),
    );
  });
});
