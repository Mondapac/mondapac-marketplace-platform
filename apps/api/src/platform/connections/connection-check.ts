import { Logger } from '@nestjs/common';
import type { MarketId } from '@mondapac/shared-kernel';
import type { ConnectionService, PlainConnectionValues } from './connection-service';

/**
 * What a test of a connection found:
 * - `working`: the service answered with these values;
 * - `refused`: the service answered that it does not accept them;
 * - `no-answer`: nothing certain (no answer in time, an error, or an answer we do not know). It says
 *   nothing about the values, so it is never shown as refused.
 */
export const CONNECTION_CHECK_OUTCOMES = ['working', 'refused', 'no-answer'] as const;
export type ConnectionCheckOutcome = (typeof CONNECTION_CHECK_OUTCOMES)[number];

/** How long one request of a test may take, the reading of the body included. */
export const CONNECTION_CHECK_TIMEOUT_MS = 5_000;
/** A test reads no more than this of an answer. */
export const CONNECTION_CHECK_MAX_BYTES = 64 * 1024;

/** `fetch`, narrowed to what a test sends, so tests pass a stand-in and never reach a network. */
export type ConnectionFetch = (
  url: string,
  init: {
    readonly method: 'GET' | 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly redirect: 'error';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

/** Nest token of the {@link ConnectionFetch} the tests of connections use. */
export const CONNECTION_FETCH = Symbol('CONNECTION_FETCH');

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
  values: PlainConnectionValues,
  ask: ConnectionAsk,
  marketId: MarketId,
) => Promise<ConnectionCheckOutcome>;

async function boundedText(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > CONNECTION_CHECK_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/**
 * Tests the values of a service with its own probe. https only, no redirect, one time limit, a size
 * limit, no retry. An error of the client can quote the address, which may hold a key: it is dropped,
 * and the log says the service and the outcome only.
 */
export class ConnectionTester {
  readonly #logger = new Logger('ConnectionTester');

  constructor(
    private readonly fetchImpl: ConnectionFetch,
    private readonly timeoutMs: number = CONNECTION_CHECK_TIMEOUT_MS,
  ) {}

  /** Null for a service that cannot be tested from here. */
  async test(
    service: ConnectionService,
    marketId: MarketId,
    values: PlainConnectionValues,
  ): Promise<ConnectionCheckOutcome | null> {
    if (service.probe === undefined) return null;
    let outcome: ConnectionCheckOutcome;
    try {
      outcome = await service.probe(values, (request) => this.#ask(request), marketId);
    } catch {
      outcome = 'no-answer';
    }
    this.#logger.log({ msg: 'connections.tested', service: service.code, outcome, marketId });
    return outcome;
  }

  async #ask({ url, method = 'GET', headers = {}, body }: ConnectionRequest) {
    if (!url.startsWith('https://')) throw new TypeError('A connection is tested over https only');
    try {
      const response = await this.fetchImpl(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await boundedText(response);
      return text === null ? null : { status: response.status, text };
    } catch {
      return null;
    }
  }
}
