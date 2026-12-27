import { Logger } from '@nestjs/common';
import { processWindow, type ProcessWindow } from '../../../platform/rate-limit/process-window';
import {
  ADDRESS_ASKS,
  type AddressAsk,
  type AddressSearchLimits,
} from '../application/ports/address-search-limits';

const MINUTE = { name: 'minute', ms: 60_000, retryAfterSeconds: 60 } as const;
const DAY = { name: 'day', ms: 24 * 60 * 60_000, retryAfterSeconds: 3600 } as const;

interface Cap {
  readonly window: typeof MINUTE | typeof DAY;
  /** For one account or client address. */
  readonly each: number;
  /** For all of them together, in this process: the cost ceiling. */
  readonly all: number;
}

export const ADDRESS_SEARCH_CAPS: Readonly<Record<AddressAsk, readonly Cap[]>> = {
  'buyer-search': [{ window: MINUTE, each: 60, all: 1200 }],
  'buyer-keep': [{ window: MINUTE, each: 5, all: 100 }],
  'seller-search': [
    { window: MINUTE, each: 60, all: 600 },
    { window: DAY, each: 500, all: 20_000 },
  ],
  'seller-keep': [
    { window: MINUTE, each: 5, all: 60 },
    { window: DAY, each: 40, all: 2000 },
  ],
};

interface Limit {
  readonly window: ProcessWindow;
  readonly retryAfterSeconds: number;
}

/**
 * {@link AddressSearchLimits} in this process's memory. The limits of one account or client come first:
 * what they refuse does not use up what everybody shares.
 */
export class ProcessAddressSearchLimits implements AddressSearchLimits {
  readonly #logger = new Logger('AddressSearchLimits');
  readonly #limits: ReadonlyMap<AddressAsk, readonly Limit[]>;

  constructor(now?: () => number) {
    const clock = now === undefined ? {} : { now };
    this.#limits = new Map(
      ADDRESS_ASKS.map((ask) => {
        const caps = ADDRESS_SEARCH_CAPS[ask];
        return [
          ask,
          [
            ...caps.map(({ window, each }) => ({
              window: processWindow(each, window.ms, clock),
              retryAfterSeconds: window.retryAfterSeconds,
            })),
            ...caps.map(({ window, all }) => ({
              window: processWindow(Infinity, window.ms, {
                ...clock,
                total: all,
                // Once per window at most: an alert rule can watch this message.
                onTotalSpent: () =>
                  this.#logger.warn({
                    msg: 'shipping.address-search.process-limit',
                    ask,
                    window: window.name,
                  }),
              }),
              retryAfterSeconds: window.retryAfterSeconds,
            })),
          ],
        ] as const;
      }),
    );
  }

  take(ask: AddressAsk, who: string): number | null {
    for (const { window, retryAfterSeconds } of this.#limits.get(ask)!) {
      if (!window.take(who)) return retryAfterSeconds;
    }
    return null;
  }
}
