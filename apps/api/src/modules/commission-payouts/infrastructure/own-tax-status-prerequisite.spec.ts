import { err, ok, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { OwnTaxStatus } from '../../tax/contracts/own-tax-status.contract';
import { OwnTaxStatusPrerequisite } from './own-tax-status-prerequisite';

describe.each([['AU'], ['ZZ']])('payouts and the tax status of Mondapac in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  const seller = '01990000-0000-7000-8000-000000000051' as Id<'Seller'>;
  const others = { check: jest.fn(() => Promise.resolve('second-factor-required' as const)) };
  const asked = jest.fn();
  const check = (live: boolean, status: OwnTaxStatus | null, open = true) =>
    new OwnTaxStatusPrerequisite(
      () => live,
      {
        ownTaxStatus: (...args) => {
          asked(...args);
          return Promise.resolve(status === null ? err({ code: 'tax.unavailable' }) : ok(status));
        },
        ownRegistrations: () => Promise.reject(new Error('not asked here')),
      },
      others,
      open,
    ).check(context, seller);
  beforeEach(() => jest.clearAllMocks());

  it.each([['unknown' as const], [null]])('sends no real payout when it is %s', async (status) => {
    await expect(check(true, status)).resolves.toBe('unavailable');
    expect(others.check).not.toHaveBeenCalled();
  });

  it.each([['registered' as const], ['not-registered' as const]])(
    'leaves a real payout to the other checks when it is %s',
    async (status) => {
      await expect(check(true, status)).resolves.toBe('second-factor-required');
      expect(asked).toHaveBeenCalledWith(context);
      expect(others.check).toHaveBeenCalledWith(context, seller);
    },
  );

  it('sends no real payout while real payouts are not open, whatever the other checks say', async () => {
    await expect(check(true, 'registered', false)).resolves.toBe('unavailable');
    expect(others.check).not.toHaveBeenCalled();
    await expect(check(false, 'registered', false)).resolves.toBe('second-factor-required');
  });

  it('does not ask in the test mode of the provider', async () => {
    await expect(check(false, 'unknown')).resolves.toBe('second-factor-required');
    expect(asked).not.toHaveBeenCalled();
  });
});
