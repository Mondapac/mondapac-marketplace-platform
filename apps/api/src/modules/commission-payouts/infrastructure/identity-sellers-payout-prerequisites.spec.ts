import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SellerOwnerSecondFactorReader } from '../../identity/contracts/seller-owner-second-factor.contract';
import type {
  BusinessRecheck,
  SellerBusinessRecheckReader,
} from '../../sellers/contracts/seller-business-recheck.contract';
import type { OwnTaxStatus, OwnTaxStatusFacade } from '../../tax/contracts/own-tax-status.contract';
import {
  PAYOUT_PREREQUISITES,
  type PayoutPrerequisites,
} from '../application/ports/payout-gateways';
import { ConnectionValues } from '../../../platform/connections/connection-values';
import type { Connections } from '../../../platform/connections/connections';
import { commissionPayoutsProviders } from './commission-payouts-providers';
import { IdentitySellersPayoutPrerequisites } from './identity-sellers-payout-prerequisites';

const SELLER = '01928a3c-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const DENIED = { code: 'access.denied' } as const;

describe.each(['AU', 'ZZ'])('the payout prerequisites in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  let error: jest.SpyInstance;
  let owners: jest.Mocked<SellerOwnerSecondFactorReader>;
  let businesses: jest.Mocked<SellerBusinessRecheckReader>;

  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    owners = { ownersSecured: jest.fn().mockResolvedValue(ok(new Map([[SELLER, true]]))) };
    businesses = { businessRechecksOf: jest.fn() };
    answer('done');
  });
  afterEach(() => error.mockRestore());

  const answer = (recheck: BusinessRecheck) =>
    businesses.businessRechecksOf.mockResolvedValue(ok(new Map([[SELLER, recheck]])));
  const check = (live: boolean) =>
    new IdentitySellersPayoutPrerequisites(owners, businesses, () => live).check(context, SELLER);

  describe.each([true, false])('with a live key: %s', (live) => {
    it('lets a seller through only when both say yes, and asks as the caller', async () => {
      await expect(check(live)).resolves.toBe('ok');
      expect(owners.ownersSecured.mock.calls).toEqual([[context, [SELLER]]]);
      expect(businesses.businessRechecksOf.mock.calls).toEqual([[context, [SELLER]]]);
      expect(error).not.toHaveBeenCalled();
    });

    it('names the second factor first, then the business number', async () => {
      answer('not-done');
      await expect(check(live)).resolves.toBe('business-id-recheck');
      owners.ownersSecured.mockResolvedValue(ok(new Map([[SELLER, false]])));
      await expect(check(live)).resolves.toBe('second-factor-required');
    });

    it('is unavailable, with a log line, on a refusal and on an answer without the seller', async () => {
      owners.ownersSecured.mockResolvedValueOnce(err(DENIED));
      await expect(check(live)).resolves.toBe('unavailable');
      owners.ownersSecured.mockResolvedValueOnce(ok(new Map()));
      await expect(check(live)).resolves.toBe('unavailable');
      businesses.businessRechecksOf.mockResolvedValueOnce(err(DENIED));
      await expect(check(live)).resolves.toBe('unavailable');
      businesses.businessRechecksOf.mockResolvedValueOnce(ok(new Map()));
      await expect(check(live)).resolves.toBe('unavailable');
      answer('something-new' as never);
      await expect(check(live)).resolves.toBe('unavailable');
      expect(error).toHaveBeenCalledTimes(5);
    });

    it('passes a failed read on, so that the run alerts', async () => {
      businesses.businessRechecksOf.mockRejectedValueOnce(new Error('down'));
      await expect(check(live)).rejects.toThrow('down');
      owners.ownersSecured.mockRejectedValueOnce(new Error('down'));
      await expect(check(live)).rejects.toThrow('down');
    });
  });

  describe('as the module provides it', () => {
    const provider = commissionPayoutsProviders.find((one) => one.provide === PAYOUT_PREREQUISITES);
    let key = '';
    const connections: Pick<Connections, 'siteStateOf'> = {
      siteStateOf: () => ({
        source: 'panel',
        revision: key,
        overlap: null,
        values: new ConnectionValues({ 'secret-key': key }),
      }),
    };
    const provided = (stripeSecretKey: string, status: OwnTaxStatus = 'registered') => {
      key = stripeSecretKey;
      const tax: OwnTaxStatusFacade = {
        ownTaxStatus: () => Promise.resolve(ok(status)),
        ownRegistrations: () => Promise.reject(new Error('not asked here')),
      };
      return provider!.useFactory(owners, businesses, connections, tax) as PayoutPrerequisites;
    };

    it('lets a live payout through when all three checks say yes, and holds it when one does not', async () => {
      const live = (status?: OwnTaxStatus) => provided('sk_live_x', status).check(context, SELLER);
      await expect(live()).resolves.toBe('ok');
      await expect(live('unknown')).resolves.toBe('unavailable');
      answer('not-done');
      await expect(live()).resolves.toBe('business-id-recheck');
      answer('done');
      owners.ownersSecured.mockResolvedValueOnce(ok(new Map([[SELLER, false]])));
      await expect(live()).resolves.toBe('second-factor-required');
      await expect(live()).resolves.toBe('ok');
    });

    it('takes live from the Stripe key in use, also after it changed', async () => {
      answer('no-register');
      const hold = provided('sk_live_x').check(context, SELLER);
      await expect(hold).resolves.toBe('business-id-recheck');
      const pass = provided('sk_test_x', 'unknown').check(context, SELLER);
      await expect(pass).resolves.toBe('ok');

      const same = provided('sk_test_x');
      await expect(same.check(context, SELLER)).resolves.toBe('ok');
      key = 'sk_live_x';
      await expect(same.check(context, SELLER)).resolves.toBe('business-id-recheck');
    });
  });

  it('holds the payout of a Market without a register with a live key, and not with a test key', async () => {
    answer('no-register');
    await expect(check(true)).resolves.toBe('business-id-recheck');
    await expect(check(false)).resolves.toBe('ok');
  });
});
