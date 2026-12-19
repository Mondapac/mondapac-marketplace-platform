import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs, type MarketConfig } from './market-config';
import { MarketRegistry } from './market-registry';
import { cityFleetsOf, configuredFleetsByArea } from './service-area-fleets';

// The city fleets an area may list (ADR-0060 phase 5), for both Market fixtures. Australia Post is
// a city fleet only when its configuration says it is not limited to trips outside the city areas.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

function withAuspost(config: MarketConfig, outsideCityAreasOnly: boolean): MarketConfig {
  const shipping = config.shipping!;
  return {
    ...config,
    shipping: {
      ...shipping,
      auspost: { ...shipping.auspost!, outsideCityAreasOnly, serviceAreas: ['far-north'] },
    },
  };
}

describe.each(TEST_MARKET_IDS)('city fleets in market %s', (marketId) => {
  const config = markets.get(marketId);

  it('never lists Australia Post while it serves only trips outside the city areas', () => {
    const codes = cityFleetsOf(withAuspost(config, true)).map((fleet) => fleet.code);
    expect(codes).not.toContain('auspost');
    expect([...configuredFleetsByArea(withAuspost(config, true)).values()].flat()).not.toContain(
      'auspost',
    );
  });

  it('lists Australia Post as a city fleet, with its configured areas, when it is not limited', () => {
    const fleet = cityFleetsOf(withAuspost(config, false)).find((one) => one.code === 'auspost');
    expect(fleet?.displayName).toBe('Australia Post');
    expect(fleet?.configuredAreas).toEqual(['far-north']);
    expect(configuredFleetsByArea(withAuspost(config, false)).get('far-north')).toEqual([
      'auspost',
    ]);
  });
});
