import type { Id } from '@mondapac/shared-kernel';
import {
  testActingAsContext,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import { SetOfferCost } from './set-cost.use-case';
import { SetRegularPrice } from './set-regular-price.use-case';
import { ViewOfferCosts } from './view-cost.use-case';

// Hassan, part 3b review L2 (pricing design 5.4): pricing's writes refuse an acting-as session.
// "Login as Seller" is view only (SEL-08, ADR-0088): the gate refuses it here before the
// use case reads its input, even when every permission is held.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<T>;

describe.each(TEST_MARKETS)('pricing in a Login as Seller session, Market %s', (code) => {
  // Cost is the seller's secret (ADR-0024): not even its read is open.
  it.each([
    ['pricing.set-regular-price', SetRegularPrice],
    ['pricing.set-cost', SetOfferCost],
    ['pricing.view-cost', ViewOfferCosts],
  ] as const)('refuses %s before anything is read', async (_name, Case) => {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const allowAll = { check: jest.fn().mockResolvedValue({ allowed: true }) };
    const useCase = new Case(createUseCaseGate(markets, allowAll), {} as never);
    const seller = testAuthenticatedActor(market, {
      population: 'seller',
      accountId: id<'Account'>(1),
      sessionId: id<'Session'>(2),
      sellerId: id<'Seller'>(3),
    });

    const answer = await useCase.execute(
      testActingAsContext(testCallContext(market, seller)),
      {} as never,
    );

    expect(answer).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(Case.access).not.toHaveProperty('whenActingAs');
  });
});
