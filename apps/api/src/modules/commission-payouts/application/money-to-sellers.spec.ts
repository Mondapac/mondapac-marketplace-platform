import { Temporal } from '@mondapac/shared-kernel';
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
      counts: {
        onItsWay: read,
        paidSince: read,
        looksBetween: read,
        firstLookAfter: read,
        sellersLookedAt: read,
      },
    }),
);

describe.each(TEST_MARKETS)('money to sellers in market %s', (code) => {
  const context = aheadContext(code);
  const { defaultCurrency: currency, timezone } = marketOf(context.market);
  const since = AHEAD_NOW.subtract({ hours: 168 });

  const HOUR = { hours: 1 } as const;

  /** The answer over these cursors: `[next look, last evaluated]`, one shop each. */
  async function view(cursors: readonly [Temporal.Instant, Temporal.Instant | null][]) {
    const asked: string[] = [];
    const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);
    const within = (test: (at: Temporal.Instant) => boolean) =>
      cursors
        .filter(([at]) => test(at))
        .sort(([a], [b]) => compare(a, b))
        .map(([at, evaluatedAt]) => ({ at, evaluatedAt, sellers: 1 }));
    const counts: MoneyToSellersReader = {
      onItsWay: (_, money) => {
        asked.push(money);
        return Promise.resolve({ amount: 500n, payouts: 2 });
      },
      paidSince: (_, money, from) => {
        asked.push(money, from.toString());
        return Promise.resolve({ amount: 70n, payouts: 1 });
      },
      looksBetween: (_, from, to) =>
        Promise.resolve(within((at) => compare(at, from) >= 0 && compare(at, to) <= 0)),
      firstLookAfter: (_, after) =>
        Promise.resolve(within((at) => compare(at, after) > 0)[0]?.at ?? null),
      sellersLookedAt: (_, after, before) =>
        Promise.resolve(within((at) => compare(at, after) > 0 && compare(at, before) < 0).length),
    };
    const useCase = new ViewMoneyToSellers(aheadGate(), {
      unitOfWork: readOnlyUnit,
      counts,
      marketOf,
    });
    const answer = await useCase.execute(context, aheadQuery());
    if (!answer.ok) throw new Error(answer.error.code);
    return { answer: answer.value, asked };
  }
  const evaluated = AHEAD_NOW.subtract({ hours: 100 });
  const today = AHEAD_NOW.toZonedDateTimeISO(timezone).toPlainDate();
  /** A retry of a shop held back: looked at `minutes` ago, again an hour later. */
  const retry = (minutes: number): [Temporal.Instant, Temporal.Instant] => {
    const at = AHEAD_NOW.subtract({ minutes });
    return [at.add(HOUR), at];
  };

  it('sums in the Market currency and counts the shops to the end of the slot’s Market day', async () => {
    const day = today.add({ days: 1 });
    const dayEnd = day.add({ days: 1 }).toZonedDateTime(timezone).toInstant();
    const slot = dayEnd.subtract({ hours: 2 });
    const { answer, asked } = await view([
      [slot, evaluated],
      [dayEnd.subtract({ milliseconds: 1 }), evaluated],
      [dayEnd, evaluated],
    ]);
    expect(answer).toEqual({
      currency,
      onItsWay: { amount: 500n, payouts: 2 },
      paid: { amount: 70n, payouts: 1 },
      paidSince: since,
      nextRun: { at: slot, day, shops: 2 },
    });
    expect(asked).toEqual([currency, currency, since.toString()]);
  });

  it('never takes the retry of a shop held back for a payout run, nor counts it', async () => {
    const slot = AHEAD_NOW.add({ hours: 70 });
    const day = slot.toZonedDateTimeISO(timezone).toPlainDate();
    expect((await view([retry(5), retry(0), [slot, evaluated]])).answer.nextRun).toEqual({
      at: slot,
      day,
      shops: 1,
    });
    // Also one written after our clock was read.
    expect((await view([retry(5), retry(-2)])).answer.nextRun).toBeNull();
  });

  it('counts a slot within the hour, with those later the same day, without the retries', async () => {
    const slot = AHEAD_NOW.add({ minutes: 30 });
    const { answer } = await view([
      retry(45),
      retry(10),
      [slot, evaluated],
      [slot.add({ minutes: 5 }), null],
      [AHEAD_NOW.add({ hours: 2 }), evaluated],
    ]);
    expect(answer.nextRun).toEqual({ at: slot, day: today, shops: 3 });
  });

  it('counts a slot just past the hour of the retries once, on both sides of the limit', async () => {
    const at = (minutes: number): [Temporal.Instant, Temporal.Instant] => [
      AHEAD_NOW.add({ minutes }),
      evaluated,
    ];
    const { answer } = await view([at(62), at(65), at(66)]);
    expect(answer.nextRun).toEqual({ at: at(62)[0], day: today, shops: 3 });
  });

  it('has no next run while no slot is worked out', async () => {
    expect((await view([])).answer.nextRun).toBeNull();
  });
});
