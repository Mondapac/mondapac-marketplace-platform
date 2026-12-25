import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  AHEAD_NOW,
  aheadContext,
  aheadGate,
  aheadMarkets,
  aheadQuery,
  describeAheadAccess,
  readOnlyUnit,
} from '../../../../test/support/admin-ahead-read';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { COMMISSION_PAYOUTS_PAYOUT_VIEW } from '../contracts/permissions';
import type { MoneyToSellersReader } from './ports/money-to-sellers.reader';
import { ViewMoneyToSellers } from './use-cases/view-money-to-sellers.use-case';

// The dashboard's "Money to sellers" (dashboard plan PR 3), on both Market fixtures.

const marketOf = (market: MarketContext) => aheadMarkets.get(market.marketId);

describeAheadAccess(
  COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
  (gate, read) =>
    new ViewMoneyToSellers(gate, {
      unitOfWork: readOnlyUnit,
      marketOf,
      counts: { onItsWay: read, paidSince: read, nextSlot: read, sellersWithSlot: read },
    }),
);

describe.each(TEST_MARKETS)('money to sellers in market %s', (code) => {
  const context = aheadContext(code);
  const { defaultCurrency: currency, timezone } = marketOf(context.market);
  const since = AHEAD_NOW.subtract({ hours: 168 });

  async function view(slot: Temporal.Instant | null) {
    const asked: unknown[] = [];
    const counts: MoneyToSellersReader = {
      onItsWay: (_, money) => {
        asked.push(money);
        return Promise.resolve({ amount: 500n, payouts: 2 });
      },
      paidSince: (_, money, from) => {
        asked.push(money, from.toString());
        return Promise.resolve({ amount: 70n, payouts: 1 });
      },
      nextSlot: () => Promise.resolve(slot),
      sellersWithSlot: (_, from, to) => {
        asked.push([from, to]);
        return Promise.resolve(4);
      },
    };
    const useCase = new ViewMoneyToSellers(aheadGate(), {
      unitOfWork: readOnlyUnit,
      counts,
      marketOf,
    });
    return { answer: await useCase.execute(context, aheadQuery()), asked };
  }

  it('sums in the Market currency and counts the shops to the end of the slot’s Market day', async () => {
    const day = AHEAD_NOW.toZonedDateTimeISO(timezone).toPlainDate().add({ days: 1 });
    const slot = day.toZonedDateTime(timezone).add({ hours: 23 }).toInstant();
    const { answer, asked } = await view(slot);
    expect(answer).toEqual(
      ok({
        currency,
        onItsWay: { amount: 500n, payouts: 2 },
        paid: { amount: 70n, payouts: 1 },
        paidSince: since,
        nextRun: { at: slot, day, shops: 4 },
      }),
    );
    const dayEnd = day.add({ days: 1 }).toZonedDateTime(timezone).toInstant();
    expect(asked).toEqual([currency, currency, since.toString(), [slot, dayEnd]]);
  });

  it('has no next run while no slot is worked out', async () => {
    const { answer, asked } = await view(null);
    expect(answer).toMatchObject({ ok: true, value: { nextRun: null } });
    expect(asked).toHaveLength(3);
  });
});
