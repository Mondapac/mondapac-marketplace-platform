import type { MarketId } from '@mondapac/shared-kernel';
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
  /** An address that is a constant of the probe's file; only its query may hold a value. */
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

/** The status and the text of an answer; null when there was none, or it was too long. */
export type ConnectionAsk = (
  request: ConnectionRequest,
) => Promise<{ readonly status: number; readonly text: string } | null>;

/**
 * How a service is tested: one harmless request that needs the values, at a fixed address, and what
 * its answer means. It never creates, books or pays anything, and never returns or logs a value.
 */
export type ConnectionProbe = (
  values: Readonly<Record<string, string>>,
  ask: ConnectionAsk,
  marketId: MarketId,
  /** For what this server was set up with beside the values, such as the account a key must be of. */
  config: AppConfig,
) => Promise<ConnectionCheckOutcome>;
