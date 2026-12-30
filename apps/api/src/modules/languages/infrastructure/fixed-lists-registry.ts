import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  FIXED_LISTS,
  type FixedListCount,
  type FixedListCoverageRegistry,
  type FixedListCoverageSource,
  type FixedListText,
} from '../../../platform/languages/fixed-list-coverage';
import type { FixedListsReader } from '../application/ports/fixed-lists';

/**
 * The owners of fixed lists, bound at start by `LanguagesGateBindingModule` (catalog,
 * certification). Asks every source; a source that fails, or a list no source counts, makes the
 * answer null: the gate's fixed-lists check is then not done (fail closed).
 */
export class FixedListsRegistry implements FixedListCoverageRegistry, FixedListsReader {
  readonly #logger = new Logger('FixedListsRegistry');
  readonly #sources: FixedListCoverageSource[] = [];
  readonly expectedLists: readonly string[] = FIXED_LISTS;

  bind(source: FixedListCoverageSource): void {
    this.#sources.push(source);
  }

  count(market: MarketContext, language: string): Promise<readonly FixedListCount[] | null> {
    return this.askAll(market, 'languages.fixed-lists-count-failed', (source) =>
      source.count(market, language),
    );
  }

  names(
    market: MarketContext,
    language: string,
    original: string,
  ): Promise<readonly FixedListText[] | null> {
    return this.askAll(market, 'languages.fixed-lists-names-failed', (source) =>
      source.names(market, language, original),
    );
  }

  private async askAll<T>(
    market: MarketContext,
    failed: string,
    ask: (source: FixedListCoverageSource) => Promise<readonly T[]>,
  ): Promise<readonly T[] | null> {
    const bound = new Set(this.#sources.flatMap((source) => source.lists));
    if (!FIXED_LISTS.every((list) => bound.has(list))) return null;
    try {
      return (await Promise.all(this.#sources.map(ask))).flat();
    } catch {
      this.#logger.warn({ msg: failed, marketId: market.marketId });
      return null;
    }
  }
}
