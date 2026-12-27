import { Logger } from '@nestjs/common';
import type { Clock, MarketId } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import type { MarketRegistry } from '../market-config/market-registry';
import type { ConnectionCheckOutcome, ConnectionRequest } from './connection-probe';
import type { ConnectionService, PlainConnectionValues } from './connection-service';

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
    private readonly markets: Pick<MarketRegistry, 'get'>,
    private readonly clock: Clock,
    private readonly config: Pick<AppConfig, 'stripeAccountId' | 'mailSes'>,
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
      outcome = await service.probe(values, (request) => this.#ask(request), marketId, {
        market: this.markets.get(marketId),
        now: this.clock.now(),
        stripeAccountId: this.config.stripeAccountId,
        mailSes: this.config.mailSes,
      });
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
