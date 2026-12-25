import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SellersFacade } from '../../sellers';
import { SellersActivitiesSource } from './sellers-activities.source';

const SELLER = '01990000-0000-7000-8000-00000000e001' as Id<'Seller'>;
const ACTIVITY = '01990000-0000-7000-8000-00000000b001' as Id<'BusinessActivity'>;
const context = testCallContext(testMarketContext('ZZ', 'default'), 'system');
const sourceWith = (read: jest.Mock) =>
  new SellersActivitiesSource({ sellerBusinessActivities: read } as unknown as SellersFacade);

describe('SellersActivitiesSource', () => {
  it('asks for the one seller with the context unchanged, and answers its activities', async () => {
    const read = jest.fn().mockResolvedValue(ok(new Map([[SELLER, { activityIds: [ACTIVITY] }]])));
    expect(await sourceWith(read).activityIdsOf(context, SELLER)).toEqual([ACTIVITY]);
    expect(read).toHaveBeenCalledWith(context, [SELLER]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a refusal', () => Promise.resolve(err({ code: 'access.unavailable' }))],
    ['a missing entry', () => Promise.resolve(ok(new Map()))],
    ['a fault', () => Promise.reject(new Error('down'))],
  ])('answers null for %s, never an empty list', async (_label, answer) => {
    expect(await sourceWith(jest.fn(answer)).activityIdsOf(context, SELLER)).toBeNull();
  });
});
