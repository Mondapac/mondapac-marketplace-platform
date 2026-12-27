import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  ConnectionTester,
  type ConnectionFetch,
} from '../../src/platform/connections/connection-check';
import type { MarketConfig } from '../../src/platform/market-config/market-config';

/** The tester for a service that reads neither the Market nor the server's own account. */
export const testerWith = (fetchImpl: ConnectionFetch): ConnectionTester =>
  new ConnectionTester(
    fetchImpl,
    { get: () => ({}) as MarketConfig },
    new FixedClock(Temporal.Instant.from('2026-12-27T01:00:00Z')),
    { stripeAccountId: null },
    200,
  );
