import type { MarketId } from '@mondapac/shared-kernel';
import { loadMarketMapFile, type MarketMapFile } from './market-map-file';

/**
 * The light map index of each Market (ADR-0074 decision 4), read from the first directory that has
 * one when it is first asked for, then kept: it changes only with a deployment.
 */
export class MarketMapFiles {
  readonly #files = new Map<MarketId, MarketMapFile | undefined>();

  constructor(private readonly directories: readonly string[]) {}

  /** Undefined for a Market without a file. An invalid file throws, on every call. */
  of(market: MarketId): MarketMapFile | undefined {
    if (!this.#files.has(market)) {
      let found: MarketMapFile | undefined;
      for (const directory of this.directories) {
        found ??= loadMarketMapFile(directory, market);
      }
      this.#files.set(market, found);
    }
    return this.#files.get(market);
  }
}
