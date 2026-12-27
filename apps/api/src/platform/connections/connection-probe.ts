import type { MarketId, Temporal } from '@mondapac/shared-kernel';
import type { MarketConfig } from '../market-config/market-config';
import type { AppConfig } from '../config/app-config';

/**
 * What a test of a connection found:
 * - `working`: the service answered with these values;
 * - `refused`: the service answered that it does not accept them;
 * - `no-answer`: nothing certain (no answer in time, an error, or an answer we do not know). It says
 *   nothing about the values, so it is never shown as refused.
 */
export const CONNECTION_CHECK_OUTCOMES = ['working', 'refused', 'no-answer'] as const;
export type ConnectionCheckOutcome = (typeof CONNECTION_CHECK_OUTCOMES)[number];

export interface ConnectionRequest {
  /**
   * An address on a host that is a constant of the probe's file or of the Market's file. A value goes
   * only into its query or one encoded part of its path.
   */
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

/** The status and the text of an answer; null when there was none, or it was too long. */
export type ConnectionAsk = (
  request: ConnectionRequest,
) => Promise<{ readonly status: number; readonly text: string } | null>;

/** What a probe may need besides the values: the Market's settings and the time of a signature. */
export interface ConnectionProbeContext {
  readonly market: MarketConfig;
  readonly now: Temporal.Instant;
  /** The platform's own Stripe account; null: this server is not told which one it is. */
  readonly stripeAccountId: string | null;
  /** What this server was set up with for Amazon SES; null: nothing. */
  readonly mailSes: AppConfig['mailSes'];
}

/**
 * How a service is tested: one harmless request that needs the values, at a fixed address, and what
 * its answer means. It never creates, books or pays anything, and never returns or logs a value.
 */
export type ConnectionProbe = (
  values: Readonly<Record<string, string>>,
  ask: ConnectionAsk,
  marketId: MarketId,
  context: ConnectionProbeContext,
) => Promise<ConnectionCheckOutcome>;
