import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ConnectionTester } from '../../../platform/connections/connection-check';
import type { ConnectionCheckOutcome } from '../../../platform/connections/connection-probe';
import type {
  ConnectionService,
  PlainConnectionValues,
} from '../../../platform/connections/connection-service';
import type { ConnectionCheckRecord } from '../../../platform/connections/connection-store';
import type { ConnectionTestLimit } from './ports/connection-test-limit';

// The test of a connection (Connections PR 2): on "Test connection", before entered values are saved
// and before a restore. It needs no two-step code, because it changes nothing, so it is limited per
// admin and per service. The last outcome of each set of values is kept for the page.

/**
 * What a test is for. Counted apart, so that pressing "Test connection" never keeps an admin from
 * saving a new key.
 */
export type ConnectionTestPurpose = 'button' | 'save';

/** Tests one admin may run of one service in an hour, for each purpose. */
export const CONNECTION_TESTS_PER_ADMIN = 10;
/** Tests all admins of a Market together may run of one service in an hour, for each purpose. */
export const CONNECTION_TESTS_PER_SERVICE = 30;
/** How long the outcome of a restore's test counts, so that the repeat with the code asks no second. */
export const CONNECTION_TEST_FRESH_MINUTES = 5;

export type ConnectionTestFailure =
  /** The service answered that it does not accept the values; nothing was changed. */
  | { readonly code: 'settings.connection-refused' }
  /** Nothing certain; the admin may go on without the test (`acceptUnchecked`). */
  | { readonly code: 'settings.connection-no-answer' }
  | { readonly code: 'settings.connection-not-testable' }
  | { readonly code: 'settings.connection-nothing-to-test' }
  | {
      readonly code: 'settings.connection-tests-used-up';
      readonly retryAfterSeconds: number;
    };

export interface ConnectionTestDependencies {
  readonly tester: Pick<ConnectionTester, 'test'>;
  readonly testLimit: ConnectionTestLimit;
}

/** One test, counted. `null`: the service cannot be tested from here. */
export async function countedTest(
  deps: ConnectionTestDependencies,
  context: CallContext,
  by: Id<'Account'>,
  service: ConnectionService,
  values: PlainConnectionValues,
  purpose: ConnectionTestPurpose,
): Promise<Result<ConnectionCheckOutcome | null, ConnectionTestFailure>> {
  if (service.probe === undefined) return ok(null);
  const wait = await deps.testLimit.take(context.market, by, service.code, purpose);
  if (wait !== null) {
    return err({ code: 'settings.connection-tests-used-up', retryAfterSeconds: wait });
  }
  return ok(await deps.tester.test(service, context.market.marketId, values));
}

/** Why the outcome stops a save or a restore, or null. */
export function stoppedBy(
  outcome: ConnectionCheckOutcome | null,
  acceptUnchecked: unknown,
  { mustAnswer }: Pick<ConnectionService, 'mustAnswer'>,
): ConnectionTestFailure | null {
  if (outcome === 'refused') return { code: 'settings.connection-refused' };
  if (outcome === 'no-answer' && (acceptUnchecked !== true || mustAnswer === true)) {
    return { code: 'settings.connection-no-answer' };
  }
  return null;
}

/** Whether an earlier outcome is new enough, and good enough, to go on without asking again. */
export const stillCounts = (
  check: ConnectionCheckRecord | undefined,
  now: Temporal.Instant,
  acceptUnchecked: unknown,
  service: Pick<ConnectionService, 'mustAnswer'>,
): boolean =>
  check !== undefined &&
  stoppedBy(check.outcome, acceptUnchecked, service) === null &&
  check.checkedAt.add({ minutes: CONNECTION_TEST_FRESH_MINUTES }).epochMilliseconds >
    now.epochMilliseconds;
