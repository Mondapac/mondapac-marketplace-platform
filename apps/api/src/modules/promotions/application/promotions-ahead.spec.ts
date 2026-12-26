import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  AHEAD_NOW,
  aheadContext,
  aheadGate,
  aheadId,
  aheadQuery,
  describeAheadAccess,
  readOnlyUnit,
} from '../../../../test/support/admin-ahead-read';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type { ComingUp } from '../../../platform/work-queue/coming-up';
import type { PromotionAhead } from '../contracts';
import { PROMOTIONS_PROMOTION_VIEW } from '../contracts/permissions';
import type { DiscountUseDependencies } from './discount-use-flow';
import { ListPromotionsAhead } from './use-cases/list-promotions-ahead.use-case';

// The promotions of the dashboard's "Next 7 days" (dashboard plan PR 3), on both Market fixtures.

const deps = (
  read: (market: MarketContext) => Promise<ComingUp<PromotionAhead>>,
  status: 'active' | 'off' | null = 'active',
  configured = true,
) =>
  ({
    unitOfWork: readOnlyUnit,
    policy: { settings: () => (configured ? {} : null) },
    settings: { find: () => Promise.resolve(status && { status }) },
    discountUses: { platformPromotionsAhead: read },
  }) as unknown as DiscountUseDependencies;

describeAheadAccess(
  PROMOTIONS_PROMOTION_VIEW.key,
  (gate, read) => new ListPromotionsAhead(gate, deps(read)),
);

describe.each(TEST_MARKETS)('promotions ahead in market %s', (code) => {
  const found = {
    items: [
      {
        kind: 'coupon-ends' as const,
        ends: true,
        at: AHEAD_NOW.add({ hours: 3 }),
        promotionId: aheadId<'Promotion'>(1),
        name: 'Welcome back',
      },
    ],
    total: 1,
  };
  const list = (status: 'active' | 'off' | null, configured?: boolean) =>
    new ListPromotionsAhead(
      aheadGate(),
      deps(() => Promise.resolve(found), status, configured),
    ).execute(aheadContext(code), aheadQuery());

  it('lists them only while promotions are on in the Market', async () => {
    expect(await list('active')).toEqual(ok(found));
    const none = ok({ items: [], total: 0 });
    expect(await list('off')).toEqual(none);
    expect(await list(null)).toEqual(none);
    expect(await list('active', false)).toEqual(none);
  });
});
