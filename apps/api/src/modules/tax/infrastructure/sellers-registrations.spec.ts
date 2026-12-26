import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type {
  SellerTaxRegistration,
  SellerTaxRegistrationReader,
} from '../../sellers/contracts/seller-tax-registration.contract';
import { SellersRegistrations } from './sellers-registrations';

// The adapter over sellers' restricted contract, on both Market fixtures: batches of 100 at one
// instant, and any refusal, fault or missing seller fails the whole read.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const T0 = Temporal.Instant.from('2026-12-25T10:00:00Z');

describe.each(['AU', 'ZZ'] as const)('seller registrations for tax in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const NO: SellerTaxRegistration = {
    registered: false,
    periodId: id<'TaxRegistrationPeriod'>(0xe1),
  };
  const answering = (
    taxRegistrationOf: SellerTaxRegistrationReader['taxRegistrationOf'],
  ): SellersRegistrations => new SellersRegistrations({ taxRegistrationOf });

  it('asks for each seller once, in batches of at most 100, all at the same instant', async () => {
    const calls: { size: number; at: Temporal.Instant }[] = [];
    const sellers = Array.from({ length: 201 }, (_, n) => id<'Seller'>(n + 1));
    const adapter = answering((ctx, ids, at) => {
      expect(ctx).toBe(context);
      calls.push({ size: ids.length, at });
      return Promise.resolve(ok(new Map(ids.map((s) => [s, NO]))));
    });
    const found = await adapter.at(context, [...sellers, ...sellers], T0);
    expect([...found!.keys()]).toEqual(sellers);
    expect(calls).toEqual([100, 100, 1].map((size) => ({ size, at: T0 })));
  });

  it('asks nobody for no seller', async () => {
    const adapter = answering(() => Promise.reject(new Error('not asked')));
    expect(await adapter.at(context, [], T0)).toEqual(new Map());
  });

  it.each<[string, SellerTaxRegistrationReader['taxRegistrationOf'], string]>([
    [
      'sellers refuses',
      () => Promise.resolve(err({ code: 'sellers.unavailable' })),
      'sellers.unavailable',
    ],
    ['sellers throws', () => Promise.reject(new Error('down')), 'fault'],
    ['a seller is missing from the answer', () => Promise.resolve(ok(new Map())), 'seller-missing'],
  ])('answers null and logs only a reason when %s', async (_name, read, reason) => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expect(await answering(read).at(context, [id<'Seller'>(1)], T0)).toBeNull();
    expect(log.mock.calls).toEqual([
      [
        {
          msg: 'tax.seller-registration-unavailable',
          reason,
          marketId: code,
          correlationId: context.correlationId,
        },
      ],
    ]);
    log.mockRestore();
  });
});
