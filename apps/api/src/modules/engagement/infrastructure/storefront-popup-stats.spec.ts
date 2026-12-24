import { err, ok, Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { StorefrontPopupStats } from './storefront-popup-stats';

const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const from = Temporal.PlainDate.from('2026-12-01');
const to = Temporal.PlainDate.from('2026-12-07');
const ids = Array.from({ length: 150 }, (_, n) => `popup-${n}`);
type View = ConstructorParameters<typeof StorefrontPopupStats>[0];

describe('the popup numbers behind the popups list', () => {
  it("asks the admin's own read in batches it accepts, with the caller's context", async () => {
    const asked: number[] = [];
    const view = {
      execute: (caller: unknown, { query }: { query: Record<string, string> }) => {
        expect(caller).toBe(context);
        expect(query).toMatchObject({ from: '2026-12-01', to: '2026-12-07' });
        const popups = query['ids']!.split(',').map((popupId) => ({ popupId, shown: 2, used: 1 }));
        asked.push(popups.length);
        return Promise.resolve(ok({ popups }));
      },
    } as unknown as View;
    const counts = await new StorefrontPopupStats(view).countsOf(context, ids, from, to);
    expect(asked).toEqual([100, 50]);
    expect(counts?.size).toBe(150);
    expect(counts?.get('popup-149')).toEqual({ shown: 2, used: 1 });
  });

  it('answers null when the read is refused', async () => {
    const view = {
      execute: () => Promise.resolve(err({ code: 'access.denied' })),
    } as unknown as View;
    expect(await new StorefrontPopupStats(view).countsOf(context, ids, from, to)).toBeNull();
  });
});
