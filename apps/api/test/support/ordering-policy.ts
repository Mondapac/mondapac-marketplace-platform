import { loadServiceAreas } from '../../src/platform/market-config/service-area-config';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  ConfigOrderingPolicy,
  type AcceptanceRulesReader,
  type PaymentWindowReader,
  type PickupDaysAheadReader,
} from '../../src/modules/ordering/infrastructure/config-ordering-policy';
import { DEFAULT_PAYMENT_WINDOW_MINUTES } from '../../src/modules/ordering/domain/payment-window';
import type { AcceptanceRules } from '../../src/modules/ordering/domain/acceptance';
import { TEST_MARKET_IDS, TEST_SERVICE_AREA_CONFIG_DIRS } from './test-config';
import { FixedServiceAreaReader } from '../../src/platform/market-config/service-area-reader';

export const testAreas = loadServiceAreas(TEST_SERVICE_AREA_CONFIG_DIRS, TEST_MARKET_IDS);

/** How far ahead a closed store takes Pickup: the setting's initial value, the Market's config. */
export const testPickupDays = (markets: MarketRegistry): PickupDaysAheadReader => ({
  read: ({ market }) =>
    Promise.resolve(markets.get(market.marketId).sellers?.storeHours.pickupDaysAheadMax ?? null),
});

/** The payment time limit no admin changed. */
export const testPaymentWindow: PaymentWindowReader = {
  read: () => Promise.resolve(DEFAULT_PAYMENT_WINDOW_MINUTES),
};

/** Ordering's Market settings over the test Markets and their ServiceAreas. */
export const testOrderingPolicy = (markets: MarketRegistry): ConfigOrderingPolicy =>
  new ConfigOrderingPolicy(
    markets,
    new FixedServiceAreaReader(testAreas),
    testAcceptance,
    testPickupDays(markets),
    testPaymentWindow,
  );

/**
 * The Order acceptance settings the tests run with: automatic (the platform accepts at payment),
 * with the settings' defaults (30 minutes, 120 business minutes Monday to Saturday 09:00 to 18:00,
 * targets of 10 and 60 minutes, 24 hours of ready grace). A test that needs the seller's step overrides `acceptanceRules`.
 */
export const TEST_ACCEPTANCE_RULES: AcceptanceRules = Object.freeze({
  enabled: false,
  fastMinutes: 30,
  businessMinutes: 120,
  fastTargetMinutes: 10,
  businessTargetMinutes: 60,
  businessHours: Object.freeze({ days: [1, 2, 3, 4, 5, 6], open: '09:00', close: '18:00' }),
  readyGraceHours: 24,
  reminderMinutes: 10,
  storeHoursEnabled: false,
});
export const testAcceptance: AcceptanceRulesReader = {
  read: () => Promise.resolve(TEST_ACCEPTANCE_RULES),
};
