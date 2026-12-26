import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AccessDecision } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLACED_IN_MAX_SPANS, SellerOrdersPlacedIn } from './seller-orders-placed-in.use-case';

// The number an admin sees before a tax registration change (ADR-0073 decision 2.7). The counting
// itself is covered against PostgreSQL in test/db/ordering-work-queue-counts.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad test id');
  return parsed.value;
};
const KEY = 'sellers.tax-registration.manage';
const SELLER = id<'Seller'>(1);
const at = (text: string) => Temporal.Instant.from(text);
const SPAN = { from: at('2026-12-01T00:00:00Z'), to: at('2026-12-25T00:00:00Z') };

describe.each(['AU', 'ZZ'])('SellerOrdersPlacedIn in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xad),
      sessionId: id<'Session'>(0x62),
      sellerId: null,
    }),
  );
  const asked: unknown[] = [];
  const useCase = (held: readonly string[]) =>
    new SellerOrdersPlacedIn(
      createUseCaseGate(markets, {
        check: (_context, { rule }): Promise<AccessDecision> =>
          Promise.resolve(
            rule.kind === 'permissions' && rule.allOf.every((key) => held.includes(key))
              ? { allowed: true }
              : { allowed: false, denial: { code: 'access.denied' } },
          ),
      }),
      {
        unitOfWork: { run: (_market: MarketContext, work: () => unknown) => work() },
        orders: {
          countPlacedIn: (...call: readonly unknown[]) => {
            asked.push(call);
            return Promise.resolve(4);
          },
        },
      } as never,
    );
  beforeEach(() => void (asked.length = 0));

  it('answers the number to who may change the tax registration, in its own Market', async () => {
    expect(await useCase([KEY]).execute(admin, { sellerId: SELLER, spans: [SPAN] })).toEqual({
      ok: true,
      value: 4,
    });
    expect(asked).toEqual([[market, SELLER, [SPAN]]]);
  });

  it('refuses an admin who may only look at it', async () => {
    expect(
      await useCase(['sellers.tax-registration.view']).execute(admin, {
        sellerId: SELLER,
        spans: [SPAN],
      }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(asked).toEqual([]);
  });

  it.each([
    [{ sellerId: 'x', spans: [SPAN] }],
    [{ sellerId: SELLER, spans: [] }],
    [{ sellerId: SELLER, spans: [{ from: SPAN.to, to: SPAN.from }] }],
    [{ sellerId: SELLER, spans: [{ from: '2026-12-01', to: SPAN.to }] }],
    [{ sellerId: SELLER, spans: Array.from({ length: PLACED_IN_MAX_SPANS + 1 }, () => SPAN) }],
  ])('refuses a wrong question (%#)', async (input) => {
    expect(await useCase([KEY]).execute(admin, input)).toEqual({
      ok: false,
      error: { code: 'validation.failed' },
    });
  });
});
