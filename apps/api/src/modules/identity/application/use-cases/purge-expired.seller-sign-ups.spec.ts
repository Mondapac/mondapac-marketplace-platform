import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { IdentityFakes } from '../../../../../test/support/identity-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import { MarketConfigIdentityPolicy } from '../../infrastructure/market-config-identity-policy';
import { PurgeExpired } from './purge-expired.use-case';

const NOW = Temporal.Instant.from('2026-12-26T01:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true }),
});

describe.each(TEST_MARKETS)('the purge of seller sign-up requests in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);

  it.each([
    ['after the password window of the Market', true],
    ['after an hour where the Market has no code rules any more (Hassan L1)', false],
  ])('runs %s', async (_name, withRules) => {
    const fakes = new IdentityFakes();
    const policy = new MarketConfigIdentityPolicy(markets);
    const rules = policy.sellerSignUpCodePolicy(market)!;
    if (!withRules) jest.spyOn(policy, 'sellerSignUpCodePolicy').mockReturnValue(null);
    const purge = jest.spyOn(fakes.sellerSignUpRepository, 'purgeExpired');
    const journeys = jest.spyOn(fakes.sellerSignUpJourneyRepository, 'purgeStartedBefore');

    const result = await new PurgeExpired(gate, {
      unitOfWork: fakes.unitOfWork,
      sessions: fakes.sessionRepository,
      throttles: fakes.throttleRepository,
      records: fakes.recordRepository,
      links: fakes.linkRepository,
      challenges: fakes.challengeRepository,
      invitations: fakes.invitationRepository,
      sellerSignUps: fakes.sellerSignUpRepository,
      sellerSignUpJourneys: fakes.sellerSignUpJourneyRepository,
      retention: fakes.retention,
      policy,
      clock: new FixedClock(NOW),
    }).execute(testCallContext(market, 'system', 'seller-sign-up-purge-1'), {});

    expect(result.ok).toBe(true);
    const minutes = withRules ? rules.passwordWindowMinutes : 60;
    expect(purge).toHaveBeenCalledWith(market, NOW.subtract({ minutes }));
    // What reporting counts from goes 35 days after the start (seller sign-up 4.2).
    expect(journeys).toHaveBeenCalledWith(market, NOW.subtract({ hours: 35 * 24 }));
  });
});
