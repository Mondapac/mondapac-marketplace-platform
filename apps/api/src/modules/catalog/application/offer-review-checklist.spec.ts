import { err, ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { checklistGuard } from '../domain/review-checklist-guard';
import type { BusinessActivityState } from '../domain/business-activity';
import {
  MAX_OFFER_CHECKLIST_ITEM_IDS,
  offerChecklistBasis,
  parseChecklistItemIds,
  type OfferChecklistDependencies,
} from './offer-review-checklist';
import type { BusinessActivityReader } from './ports/business-activity.reader';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

// Business activities v2, phase 5: what an approval of a seller's first Offer must tick.

let sequence = 0;
const v7 = <K extends string>(): Id<K> =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10))) as Id<K>;
const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');

const unitOfWork = {
  run: (_m: unknown, work: () => Promise<unknown>) => work(),
} as unknown as UnitOfWork;

function activity(
  id: Id<'BusinessActivity'>,
  items: readonly Id<'ActivityChecklistItem'>[],
  status: BusinessActivityState['status'] = 'active',
): BusinessActivityState {
  return {
    id,
    code: `a-${id.slice(-4)}`,
    status,
    description: null,
    names: [{ locale: 'en-AU', name: 'Butcher' }],
    categoryIds: [],
    reviewChecklist: items.map((item, n) => ({ id: item, text: `Item ${n + 1}` })),
    createdBy: v7<'Account'>(),
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  };
}

describe.each(['AU', 'ZZ'])('review checklist of a first Offer in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  const sellerId = v7<'Seller'>();
  const offerId = v7<'Offer'>();

  function deps(input: {
    hasPublished?: boolean;
    carried?: readonly Id<'BusinessActivity'>[] | 'down';
    states?: readonly BusinessActivityState[];
  }): OfferChecklistDependencies {
    return {
      unitOfWork,
      offerChecklist: {
        sellerHasPublishedOffer: () => Promise.resolve(input.hasPublished ?? false),
        recordTicks: () => Promise.resolve(),
        ticksOf: () => Promise.resolve([]),
      },
      reviewActivities: {
        reviewActivityIdsOf: () =>
          Promise.resolve(
            input.carried === 'down'
              ? err({ code: 'access.unavailable' })
              : ok(input.carried ?? []),
          ),
      },
      activityReader: {
        byIds: () => Promise.resolve(input.states ?? []),
      } as unknown as BusinessActivityReader,
    };
  }

  it('needs nothing once the seller has a published Offer', async () => {
    const answer = await offerChecklistBasis(
      deps({ hasPublished: true }),
      context,
      offerId,
      sellerId,
    );
    expect(answer).toEqual(ok({ required: false, activities: [], items: [] }));
  });

  it('lists the items of every carried activity, main first, skipping unknown ones', async () => {
    const main = v7<'BusinessActivity'>();
    const extra = v7<'BusinessActivity'>();
    const gone = v7<'BusinessActivity'>();
    const [a, b, c] = [
      v7<'ActivityChecklistItem'>(),
      v7<'ActivityChecklistItem'>(),
      v7<'ActivityChecklistItem'>(),
    ];
    const answer = await offerChecklistBasis(
      deps({
        carried: [main, gone, extra],
        states: [activity(extra, [c], 'inactive'), activity(main, [a, b])],
      }),
      context,
      offerId,
      sellerId,
    );
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.required).toBe(true);
    expect(answer.value.activities.map((x) => [x.id, x.active])).toEqual([
      [main, true],
      [extra, false],
    ]);
    expect(answer.value.items).toEqual([
      { itemId: a, activityId: main },
      { itemId: b, activityId: main },
      { itemId: c, activityId: extra },
    ]);
  });

  it('is required with no item when the seller carries no activity', async () => {
    expect(await offerChecklistBasis(deps({ carried: [] }), context, offerId, sellerId)).toEqual(
      ok({ required: true, activities: [], items: [] }),
    );
  });

  it('fails closed when the activities cannot be read', async () => {
    expect(
      await offerChecklistBasis(deps({ carried: 'down' }), context, offerId, sellerId),
    ).toEqual(err({ code: 'access.unavailable' }));
  });
});

describe('checklistGuard (catalog)', () => {
  const [a, b] = [v7<'ActivityChecklistItem'>(), v7<'ActivityChecklistItem'>()];
  it('passes an empty checklist with no tick and a complete one in any order', () => {
    expect(checklistGuard([], []).ok).toBe(true);
    expect(checklistGuard([a, b], [b, a]).ok).toBe(true);
  });
  it('names the missing items in checklist order', () => {
    expect(checklistGuard([a, b], [])).toEqual(
      err({ code: 'offer.checklist-incomplete', missing: [a, b] }),
    );
    expect(checklistGuard([a, b], [b])).toEqual(
      err({ code: 'offer.checklist-incomplete', missing: [a] }),
    );
  });
  it('calls an id off the checklist a stale page', () => {
    expect(checklistGuard([a], [a, b])).toEqual(err({ code: 'offer.checklist-changed' }));
    expect(checklistGuard([], [a])).toEqual(err({ code: 'offer.checklist-changed' }));
  });
});

describe('parseChecklistItemIds', () => {
  it('reads absent as none and deduplicates', () => {
    const a = v7<'ActivityChecklistItem'>();
    expect(parseChecklistItemIds(undefined)).toEqual(ok([]));
    expect(parseChecklistItemIds([a, a])).toEqual(ok([a]));
  });
  it('refuses a non-array, a malformed id and too many ids', () => {
    expect(parseChecklistItemIds('x')).toEqual(err({ path: 'checklistItemIds', code: 'type' }));
    expect(parseChecklistItemIds([1])).toEqual(err({ path: 'checklistItemIds', code: 'format' }));
    expect(parseChecklistItemIds(['not-an-id'])).toEqual(
      err({ path: 'checklistItemIds', code: 'format' }),
    );
    const many = Array.from({ length: MAX_OFFER_CHECKLIST_ITEM_IDS + 1 }, () => v7());
    expect(parseChecklistItemIds(many)).toEqual(err({ path: 'checklistItemIds', code: 'length' }));
  });
});
