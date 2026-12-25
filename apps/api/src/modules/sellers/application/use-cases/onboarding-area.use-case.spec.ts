import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AddressFormatSpec } from '../../domain/address';
import type { DraftServiceArea } from '../ports/seller-market-formats';
import { OnboardingArea } from './onboarding-area.use-case';

const gate = createUseCaseGate(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
  null,
);
const FORMAT = { postcodePattern: '^[0-9]{4}$' } as AddressFormatSpec;
const AREAS: Record<string, DraftServiceArea> = {
  '4119': { code: 'north', sellerOnboardingEnabled: true },
  '4500': { code: 'coast', sellerOnboardingEnabled: false },
};

function setUp(format: AddressFormatSpec | null = FORMAT) {
  const areaFor = jest.fn((_market: unknown, postcode: string) =>
    Promise.resolve(AREAS[postcode] ?? null),
  );
  const useCase = new OnboardingArea(gate, {
    addressFormats: { formatOf: () => format },
    areas: { areaFor, lookup: jest.fn() },
  });
  const context = testCallContext(testMarketContext('AU', PLATFORM_TENANT_ID), 'anonymous');
  return { areaFor, ask: (postcode: unknown) => useCase.execute(context, { postcode }) };
}

describe('sellers.onboarding-area', () => {
  it.each([
    ['4119', 'open'],
    [' 4119 ', 'open'],
    ['4500', 'not-yet'],
    ['9999', 'not-yet'],
    ['411', 'unknown'],
    ['Underwood', 'unknown'],
  ])('answers %j with %s', async (postcode, answer) => {
    expect(await setUp().ask(postcode)).toEqual({ ok: true, value: answer });
  });

  it('reads no area for text that is not a postcode of the Market', async () => {
    const { ask, areaFor } = setUp();
    await ask('411');
    expect(areaFor).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'characters'],
    [['4119', '4500'], 'characters'],
    ['', 'length'],
    ['4'.repeat(17), 'length'],
    ['41\u202e19', 'characters'],
  ])('refuses %j', async (postcode, code) => {
    expect(await setUp().ask(postcode)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'postcode', code }] },
    });
  });

  it('never says "not yet" when the areas or the format cannot be read', async () => {
    const broken = setUp();
    broken.areaFor.mockRejectedValue(new Error('down'));
    const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
    expect(await broken.ask('4119')).toEqual(unavailable);
    expect(await setUp(null).ask('4119')).toEqual(unavailable);
  });
});
