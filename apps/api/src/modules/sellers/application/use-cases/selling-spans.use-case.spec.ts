import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { inMemoryStoreHours } from '../../../../../test/support/store-hours-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MAX_SELLING_SPANS_SELLERS } from '../../contracts/sellers.facade';
import type { StoreBreakHistory } from '../../domain/selling-spans';
import { SellersFacadeImplementation } from '../../presentation/sellers.facade';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHours } from '../ports/market-hours';
import { SellingSpansSystem } from './selling-spans-system.use-case';
import { SellingSpans } from './selling-spans.use-case';

// `sellingSpansOf` on both Market fixtures, in memory; what counts is domain/selling-spans.spec.ts,
// PostgreSQL is test/db/seller-store-hours.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKET_IDS)('SellingSpans in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const zone = markets.get(market.marketId).timezone;
  const NOW = Temporal.Instant.from('2026-12-20T00:00:00Z');
  const day = (n: number) => NOW.add({ hours: n * 24 });
  const FROM = day(-90);
  const ALWAYS: readonly TimeSpan[] = [{ from: FROM, to: null }];
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);
  const gate = createUseCaseGate(markets, null);
  const buyer = testCallContext(market, 'anonymous');
  const job = testCallContext(market, 'system');
  let zones: Map<string, string>;
  let approved: Map<Id<'Seller'>, readonly TimeSpan[]>;
  let breaks: Map<string, StoreBreakHistory | 'too-many'>;
  let marketHours: MarketHours | null;
  let broken: boolean;
  let identityDown: boolean;
  let asked: [unknown, number, Temporal.Instant][];

  const facade = () => {
    const deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => unknown) => work(),
        runOnce: () => Promise.reject(new Error()),
      } as never,
      storeHours: inMemoryStoreHours(
        () => new Map(),
        () => broken,
        undefined,
        undefined,
        () => breaks,
      ),
      marketHours: { read: () => Promise.resolve(marketHours) },
      revisions: {
        approvedZones: (_market: unknown, sellers: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            new Map(
              sellers.flatMap((id) =>
                zones.has(id) ? [[id, { operatingTimezone: zones.get(id)! }] as const] : [],
              ),
            ),
          ),
      } as unknown as BusinessFileRevisionRepository,
      approvedSpans: {
        approvedSpansOf: (
          context: unknown,
          sellers: readonly Id<'Seller'>[],
          from: Temporal.Instant,
        ) => {
          asked.push([context, sellers.length, from]);
          return identityDown
            ? Promise.reject(new Error('down'))
            : Promise.resolve(new Map([...approved].filter(([id]) => sellers.includes(id))));
        },
      },
      clock,
    };
    return new SellersFacadeImplementation({
      sellingSpans: new SellingSpans(gate, deps),
      sellingSpansSystem: new SellingSpansSystem(gate, deps),
    } as never);
  };
  const seller = (spans = ALWAYS, inZone = zone) => {
    const id = ids.next<'Seller'>();
    zones.set(id, inZone);
    approved.set(id, spans);
    return id;
  };
  const paused = (from: number, to: number): StoreBreakHistory => ({
    pauses: [{ startsAt: day(from), until: day(to), endedAt: null }],
    closings: [],
    closedDates: [],
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    zones = new Map();
    approved = new Map();
    breaks = new Map();
    marketHours = { enabled: true, week: [], acceptanceMinutes: 480 };
    broken = false;
    identityDown = false;
    asked = [];
  });

  it('answers approved time without the breaks, the same for a buyer and a job', async () => {
    const [calm, pausing, suspended] = [seller(), seller(), seller([{ from: FROM, to: day(-30) }])];
    breaks.set(pausing, paused(-20, -18));
    breaks.set(suspended, paused(-40, -20));
    const answer = ok(
      new Map([
        [calm, ALWAYS],
        [
          pausing,
          [
            { from: FROM, to: day(-20) },
            { from: day(-18), to: null },
          ],
        ],
        [suspended, [{ from: FROM, to: day(-40) }]],
      ]),
    );
    for (const context of [buyer, job]) {
      const all = [calm, pausing, suspended, calm];
      expect(await facade().sellingSpansOf(context, all, FROM)).toEqual(answer);
    }
    expect(asked).toEqual([
      [expect.objectContaining({ actor: buyer.actor }), 3, FROM],
      [expect.objectContaining({ actor: job.actor }), 3, FROM],
    ]);
  });

  it('looks at no break while the Market has store hours switched off', async () => {
    const id = seller();
    breaks.set(id, paused(-20, -18));
    marketHours = { ...marketHours!, enabled: false };
    expect(await facade().sellingSpansOf(buyer, [id], FROM)).toEqual(ok(new Map([[id, ALWAYS]])));
  });

  it('leaves out only the seller that is not known', async () => {
    const [calm, busy, lost, unapproved] = [
      seller(),
      seller(),
      seller(ALWAYS, 'Mars/Base'),
      seller(),
    ];
    breaks.set(busy, 'too-many');
    breaks.set(lost, { ...paused(-2, -1), closedDates: [Temporal.PlainDate.from('2026-12-01')] });
    zones.delete(unapproved);
    const unknown = ids.next<'Seller'>();
    expect(
      await facade().sellingSpansOf(buyer, [busy, lost, unapproved, unknown, calm], FROM),
    ).toEqual(ok(new Map([[calm, ALWAYS]])));
  });

  it('reads many sellers in rounds and refuses a larger or malformed call whole', async () => {
    const all = Array.from({ length: MAX_SELLING_SPANS_SELLERS }, () => seller());
    const read = await facade().sellingSpansOf(buyer, all, FROM);
    expect(read.ok && read.value.size).toBe(all.length);
    expect(asked.map(([, count]) => count)).toEqual([100, 100]);
    for (const [sellers, from] of [
      [[...all, all[0]!], FROM],
      [['x' as never], FROM],
      [[all[0]!], '2026-01-01' as never],
    ] as const) {
      expect(await facade().sellingSpansOf(buyer, sellers, from)).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    }
    expect(await facade().sellingSpansOf(buyer, [], FROM)).toEqual(ok(new Map()));
    expect(asked).toHaveLength(2);
  });

  it.each([
    ['the Market settings', () => (marketHours = null)],
    ['identity', () => (identityDown = true)],
    ['the database', () => (broken = true)],
  ])('is unavailable, never a guess, without %s', async (_name, breakIt) => {
    const id = seller();
    breakIt();
    expect(await facade().sellingSpansOf(buyer, [id], FROM)).toEqual(
      err({ code: 'sellers.unavailable' }),
    );
  });
});
