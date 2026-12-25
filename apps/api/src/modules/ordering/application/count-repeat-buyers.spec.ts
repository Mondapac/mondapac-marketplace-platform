import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { nonSystemCallers, openGate } from '../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type { OrderDiscountsReader, RepeatBuyersPage } from './ports/order-discounts.reader';
import {
  CountRepeatBuyers,
  REPEAT_BUYERS_MAX_PAGES,
  REPEAT_BUYERS_PAGE,
} from './use-cases/count-repeat-buyers.use-case';

// The two totals of "Bought again in 30 days" (marketing plan PR 0.8): who may ask, the limits of
// the question, and that a group read in pages is summed whole or not answered. The query itself is
// in test/db/ordering-reporting-reads.db-spec.ts.

describe.each(TEST_MARKETS)('ordering.count-repeat-buyers in market %s', (code) => {
  const { admin, seller, customer } = nonSystemCallers(code);
  const from = Temporal.Instant.from('2026-10-01T00:00:00Z');
  const input = { window: { from, to: from.add({ hours: 24 * 7 }) }, withinDays: 30 };
  let pages: RepeatBuyersPage[];
  let asked: unknown[][];
  const count = (context: CallContext, request: unknown = input) =>
    new CountRepeatBuyers(openGate(), {
      unitOfWork: new FakeUnitOfWork(),
      discounts: {
        factsOf: () => Promise.reject(new Error('not used')),
        repeatBuyers: (_market, ...rest) => {
          asked.push(rest);
          return Promise.resolve(pages[Math.min(asked.length, pages.length) - 1]!);
        },
      } satisfies OrderDiscountsReader,
    }).execute(context, request as typeof input);

  beforeEach(() => {
    asked = [];
    pages = [{ buyers: 3, boughtAgain: 1, next: null }];
  });

  it('sums every page of the group', async () => {
    const next = { at: from, accountId: 'a' };
    pages = [{ buyers: 1000, boughtAgain: 200, next }, ...pages];
    expect(await count(admin!)).toEqual(ok({ buyers: 1003, boughtAgain: 201 }));
    expect(asked).toEqual([
      [input.window, 720, null, REPEAT_BUYERS_PAGE],
      [input.window, 720, next, REPEAT_BUYERS_PAGE],
    ]);
  });

  it('is unavailable for a group too large to read, never a rate over part of it', async () => {
    pages = [{ buyers: 1000, boughtAgain: 1, next: { at: from, accountId: 'a' } }];
    expect(await count(admin!)).toEqual(err({ code: 'access.unavailable' }));
    expect(asked).toHaveLength(REPEAT_BUYERS_MAX_PAGES);
  });

  it('refuses anyone but a platform admin and a question out of its limits, before any read', async () => {
    for (const other of [seller!, customer!]) {
      expect(await count(other)).toEqual(err({ code: 'access.denied' }));
    }
    for (const bad of [
      null,
      { ...input, window: null },
      { ...input, window: { from, to: from } },
      { ...input, window: { from, to: from.add({ hours: 24 * 401 }) } },
      { ...input, window: { from: '2026-10-01', to: input.window.to } },
      ...[0, 91, 1.5].map((withinDays) => ({ ...input, withinDays })),
    ]) {
      expect(await count(admin!, bad)).toEqual(err({ code: 'validation.failed' }));
    }
    expect(asked).toEqual([]);
  });
});
