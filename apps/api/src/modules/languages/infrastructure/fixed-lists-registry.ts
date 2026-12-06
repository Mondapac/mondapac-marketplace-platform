import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  FIXED_LISTS,
  type FixedListCount,
  type FixedListCoverageRegistry,
  type FixedListCoverageSource,
} from '../../../platform/languages/fixed-list-coverage';
import type { FixedListsReader } from '../application/ports/fixed-lists';

/**
 * The owners of fixed lists, bound at start by `LanguagesGateBindingModule` (catalog,
 * certification). Asks every source; a source that fails, or a list no source counts, makes the
 * answer null: the gate's fixed-lists check is then not done (fail closed). Counts only.
 */
export class FixedListsRegistry implements FixedListCoverageRegistry, FixedListsReader {
  readonly #logger = new Logger('FixedListsRegistry');
  readonly #sources: FixedListCoverageSource[] = [];
  readonly expectedLists: readonly string[] = FIXED_LISTS;

  bind(source: FixedListCoverageSource): void {
    this.#sources.push(source);
  }

  async count(market: MarketContext, language: string): Promise<readonly FixedListCount[] | null> {
    const counted = new Set(this.#sources.flatMap((source) => source.lists));
    if (!FIXED_LISTS.every((list) => counted.has(list))) return null;
    try {
      const answers = await Promise.all(
        this.#sources.map((source) => source.count(market, language)),
      );
      return answers.flat();
    } catch {
      this.#logger.warn({ msg: 'languages.fixed-lists-count-failed', marketId: market.marketId });
      return null;
    }
  }
}
