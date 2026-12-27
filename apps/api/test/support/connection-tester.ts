import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  ConnectionTester,
  type ConnectionFetch,
} from '../../src/platform/connections/connection-check';
import type { AppConfig } from '../../src/platform/config/app-config';
import type { MarketConfig } from '../../src/platform/market-config/market-config';

/** The tester for a service that reads neither the Market nor the server's settings. */
export const testerWith = (
  fetchImpl: ConnectionFetch,
  mailSes: AppConfig['mailSes'] = null,
): ConnectionTester =>
  new ConnectionTester(
    fetchImpl,
    { get: () => ({}) as MarketConfig },
    new FixedClock(Temporal.Instant.from('2026-12-27T01:00:00Z')),
    { stripeAccountId: null, mailSes },
    200,
  );
