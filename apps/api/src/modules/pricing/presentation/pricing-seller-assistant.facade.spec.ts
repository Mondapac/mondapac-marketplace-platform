import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { ViewOffersPrices } from '../application/use-cases/view-offers-prices.use-case';
import { PricingSellerAssistantFacadeImplementation } from './pricing-seller-assistant.facade';

// The seller assistant's read of the seller's own prices (PR 6): it passes the caller's context to
// the seller's own use case, cuts a long list into calls of 100, and keeps only what a price
// suggestion needs (no held price, no special, no Cost).

const context = {} as CallContext;
const variant = (id: string, amount: string | null, retired = false) => ({
  variantId: id,
  seriesVersion: amount === null ? null : 3,
  currency: 'AUD',
  inForce: amount === null ? null : { amount, effectiveFrom: {} },
  held: { amount: '1', submittedAt: {}, direction: 'up' },
  special: { secret: true },
  heldSpecial: null,
  retired,
});

describe('PricingSellerAssistantFacade', () => {
  it('answers the price in force and its version, nothing else', async () => {
    const execute = jest.fn().mockResolvedValue(
      ok({
        currency: 'AUD',
        offers: [{ offerId: 'o1', variants: [variant('v1', '500'), variant('v2', null, true)] }],
      }),
    );
    const facade = new PricingSellerAssistantFacadeImplementation({
      execute,
    } as unknown as ViewOffersPrices);
    const result = await facade.ownRegularPrices(context, ['o1', 'o1']);
    expect(execute).toHaveBeenCalledWith(context, { offerIds: 'o1' });
    expect(result).toEqual({
      ok: true,
      value: {
        currency: 'AUD',
        offers: [
          {
            offerId: 'o1',
            variants: [
              { variantId: 'v1', seriesVersion: 3, regularMinor: '500', retired: false },
              { variantId: 'v2', seriesVersion: null, regularMinor: null, retired: true },
            ],
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('reads 250 Offers in calls of 100', async () => {
    const execute = jest.fn().mockResolvedValue(ok({ currency: 'AUD', offers: [] }));
    const facade = new PricingSellerAssistantFacadeImplementation({
      execute,
    } as unknown as ViewOffersPrices);
    await facade.ownRegularPrices(
      context,
      Array.from({ length: 250 }, (_, i) => `o${i}`),
    );
    expect(execute).toHaveBeenCalledTimes(3);
    expect(
      (execute.mock.calls[2] as [unknown, { offerIds: string }])[1].offerIds.split(','),
    ).toHaveLength(50);
  });

  it('keeps a refusal as access.denied and any other failure as unavailable', async () => {
    const execute = jest
      .fn()
      .mockResolvedValueOnce(err({ code: 'access.denied' }))
      .mockResolvedValueOnce(err({ code: 'validation.failed', fields: [] }));
    const facade = new PricingSellerAssistantFacadeImplementation({
      execute,
    } as unknown as ViewOffersPrices);
    expect(await facade.ownRegularPrices(context, ['o1'])).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await facade.ownRegularPrices(context, ['o1'])).toEqual({
      ok: false,
      error: { code: 'pricing.unavailable' },
    });
  });
});
