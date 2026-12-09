import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { ViewOffersStock } from '../application/use-cases/view-offers-stock.use-case';
import { InventorySellerAssistantFacadeImplementation } from './inventory-seller-assistant.facade';

// The seller assistant's read of the seller's own stock (PR 6): the seller's own use case with the
// caller's context, flattened to one line per Variant and location.

const context = {} as CallContext;

describe('InventorySellerAssistantFacade', () => {
  it('flattens the stock to lines with the version a write needs', async () => {
    const execute = jest.fn().mockResolvedValue(
      ok({
        offers: [
          {
            offerId: 'o1',
            variants: [
              {
                variantId: 'v1',
                sources: [
                  {
                    variantId: 'v1',
                    sourceId: 's1',
                    onHand: 4,
                    held: 1,
                    version: 2,
                    retired: false,
                  },
                  {
                    variantId: 'v1',
                    sourceId: 's2',
                    onHand: 0,
                    held: 0,
                    version: null,
                    retired: true,
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    const facade = new InventorySellerAssistantFacadeImplementation(
      { execute } as unknown as ViewOffersStock,
      { execute: jest.fn() },
    );
    const result = await facade.ownStock(context, ['o1']);
    expect(execute).toHaveBeenCalledWith(context, { offerIds: 'o1' });
    expect(result).toEqual({
      ok: true,
      value: {
        offers: [
          {
            offerId: 'o1',
            lines: [
              { variantId: 'v1', sourceId: 's1', onHand: 4, version: 2, retired: false },
              { variantId: 'v1', sourceId: 's2', onHand: 0, version: null, retired: true },
            ],
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('held');
  });

  it('answers no stock for a seller without locations, and maps the other failures', async () => {
    const execute = jest
      .fn()
      .mockResolvedValueOnce(err({ code: 'inventory.not-ready' }))
      .mockResolvedValueOnce(err({ code: 'access.denied' }))
      .mockResolvedValueOnce(err({ code: 'validation.failed', fields: [] }));
    const facade = new InventorySellerAssistantFacadeImplementation(
      { execute } as unknown as ViewOffersStock,
      { execute: jest.fn() },
    );
    expect(await facade.ownStock(context, ['o1'])).toEqual({ ok: true, value: { offers: [] } });
    expect(await facade.ownStock(context, ['o1'])).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await facade.ownStock(context, ['o1'])).toEqual({
      ok: false,
      error: { code: 'inventory.unavailable' },
    });
  });

  it('counts low and out sell units across pages and stops at the scan cap', async () => {
    const unit = (status: 'low' | 'out') => ({ status });
    const lowStock = {
      execute: jest
        .fn()
        .mockResolvedValueOnce(
          ok({ items: [unit('low'), unit('out'), unit('out')], nextCursor: 'c1' }),
        )
        .mockResolvedValueOnce(ok({ items: [unit('low')], nextCursor: null })),
    };
    const facade = new InventorySellerAssistantFacadeImplementation(
      { execute: jest.fn() } as unknown as ViewOffersStock,
      lowStock,
    );
    expect(await facade.ownLowStockCounts(context)).toEqual({
      ok: true,
      value: { low: 2, out: 2, capped: false },
    });
    expect(lowStock.execute).toHaveBeenNthCalledWith(2, context, { limit: 100, cursor: 'c1' });

    const full = {
      execute: jest
        .fn()
        .mockResolvedValue(
          ok({ items: Array.from({ length: 100 }, () => unit('low')), nextCursor: 'more' }),
        ),
    };
    const capped = new InventorySellerAssistantFacadeImplementation(
      { execute: jest.fn() } as unknown as ViewOffersStock,
      full,
    );
    expect(await capped.ownLowStockCounts(context)).toEqual({
      ok: true,
      value: { low: 500, out: 0, capped: true },
    });
    expect(full.execute).toHaveBeenCalledTimes(5);
  });

  it('answers access.denied or unavailable for a refused low stock read', async () => {
    const make = (error: object) =>
      new InventorySellerAssistantFacadeImplementation(
        { execute: jest.fn() } as unknown as ViewOffersStock,
        { execute: jest.fn().mockResolvedValue(err(error)) },
      );
    expect(await make({ code: 'access.denied' }).ownLowStockCounts(context)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(
      await make({ code: 'validation.failed', fields: [] }).ownLowStockCounts(context),
    ).toEqual({ ok: false, error: { code: 'inventory.unavailable' } });
  });
});
