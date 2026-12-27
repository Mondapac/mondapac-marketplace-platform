import { ok, Temporal } from '@mondapac/shared-kernel';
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
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

// AU has One Tap off and ZZ on: the purge runs in both, since a ticket holds an address.
it.each(TEST_MARKETS)(
  'purges One Tap nonces and tickets past their time in market %s',
  async (code) => {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const fakes = new IdentityFakes();
    const purge = jest.spyOn(fakes.oneTapTokenRepository, 'purgeExpired').mockResolvedValue(3);
    const run = () =>
      new PurgeExpired(gate, {
        unitOfWork: fakes.unitOfWork,
        sessions: fakes.sessionRepository,
        throttles: fakes.throttleRepository,
        records: fakes.recordRepository,
        links: fakes.linkRepository,
        challenges: fakes.challengeRepository,
        invitations: fakes.invitationRepository,
        oneTapTokens: fakes.oneTapTokenRepository,
        retention: fakes.retention,
        policy: new MarketConfigIdentityPolicy(markets),
        clock: new FixedClock(NOW),
      }).execute(testCallContext(market, 'system', 'one-tap-purge-1'), {});

    expect(await run()).toMatchObject(ok({ oneTapTokens: 3 }));
    expect(purge).toHaveBeenCalledWith(market, NOW);
  },
);
