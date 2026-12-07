import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  BlockedWordCategoryRecord,
  BlockedWordListVersion,
  BlockedWordRecord,
  BlockedWordRepository,
  BlockedWordRow,
  NewCategory,
  NewStarterCategory,
} from '../ports/blocked-word.repository';

/** The blocked words tables in memory: live rows per Market, a removed row leaves the list. */
export class MemoryBlockedWords implements BlockedWordRepository {
  readonly rows: { market: string; record: BlockedWordRecord; removed: boolean }[] = [];
  readonly categoryRows: { market: string; record: BlockedWordCategoryRecord }[] = [];
  readonly versions = new Map<string, BlockedWordListVersion>();
  failReads = false;
  listLive(market: MarketContext): Promise<readonly BlockedWordRecord[]> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      this.rows
        .filter((row) => row.market === market.marketId && !row.removed)
        .map((row) => row.record)
        .sort((a, b) => a.language.localeCompare(b.language) || a.word.localeCompare(b.word)),
    );
  }
  countLive(market: MarketContext, language: string): Promise<number> {
    return this.listLive(market).then((rows) => rows.filter((r) => r.language === language).length);
  }
  addIfAbsent(market: MarketContext, record: BlockedWordRecord): Promise<boolean> {
    const live = this.rows.some(
      (row) =>
        row.market === market.marketId &&
        !row.removed &&
        row.record.language === record.language &&
        row.record.word === record.word,
    );
    if (!live) this.rows.push({ market: market.marketId, record, removed: false });
    return Promise.resolve(!live);
  }
  listAll(market: MarketContext): Promise<readonly BlockedWordRow[]> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      this.rows
        .filter((row) => row.market === market.marketId)
        .map((row) => ({
          ...row.record,
          removedAt: row.removed ? Temporal.Instant.fromEpochMilliseconds(1) : null,
        }))
        .sort((a, b) => a.language.localeCompare(b.language) || a.word.localeCompare(b.word)),
    );
  }
  removeMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]> {
    const done: Id<'ReviewsBlockedWord'>[] = [];
    for (const row of this.rows) {
      if (row.market === market.marketId && !row.removed && ids.includes(row.record.id)) {
        row.removed = true;
        done.push(row.record.id);
      }
    }
    return Promise.resolve(done);
  }
  moveMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
    categoryId: Id<'BlockedWordCategory'>,
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]> {
    const done: Id<'ReviewsBlockedWord'>[] = [];
    for (const row of this.rows) {
      if (row.market === market.marketId && !row.removed && ids.includes(row.record.id)) {
        row.record = { ...row.record, categoryId };
        done.push(row.record.id);
      }
    }
    return Promise.resolve(done);
  }
  addCategory(market: MarketContext, category: NewCategory): Promise<void> {
    this.categoryRows.push({
      market: market.marketId,
      record: {
        id: category.id,
        code: null,
        names: category.names,
        actions: category.actions,
        archived: false,
        version: 1,
      },
    });
    return Promise.resolve();
  }
  changeCategory(
    market: MarketContext,
    id: Id<'BlockedWordCategory'>,
    expectedVersion: number,
    change: Parameters<BlockedWordRepository['changeCategory']>[3],
  ): Promise<boolean> {
    const row = this.categoryRows.find(
      (candidate) => candidate.market === market.marketId && candidate.record.id === id,
    );
    if (row === undefined || row.record.version !== expectedVersion) return Promise.resolve(false);
    row.record = {
      ...row.record,
      names: change.names,
      actions: change.actions,
      archived: change.archived,
      version: expectedVersion + 1,
    };
    return Promise.resolve(true);
  }
  remove(market: MarketContext, wordId: Id<'ReviewsBlockedWord'>): Promise<boolean> {
    const row = this.rows.find(
      (r) => r.market === market.marketId && r.record.id === wordId && !r.removed,
    );
    if (row) row.removed = true;
    return Promise.resolve(row !== undefined);
  }
  hasBaseWords(market: MarketContext): Promise<boolean> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      this.rows.some((row) => row.market === market.marketId && row.record.source === 'base'),
    );
  }
  categories(market: MarketContext): Promise<readonly BlockedWordCategoryRecord[]> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      this.categoryRows.filter((row) => row.market === market.marketId).map((row) => row.record),
    );
  }
  addStarterCategories(
    market: MarketContext,
    categories: readonly NewStarterCategory[],
  ): Promise<number> {
    let added = 0;
    for (const category of categories) {
      const taken = this.categoryRows.some(
        (row) => row.market === market.marketId && row.record.code === category.code,
      );
      if (taken) continue;
      this.categoryRows.push({
        market: market.marketId,
        record: {
          id: category.id,
          code: category.code,
          names: category.names,
          actions: category.actions,
          archived: false,
          version: 1,
        },
      });
      added += 1;
    }
    return Promise.resolve(added);
  }
  listVersion(market: MarketContext): Promise<BlockedWordListVersion | null> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(this.versions.get(market.marketId) ?? null);
  }
  bumpListVersion(
    market: MarketContext,
    _at: Temporal.Instant,
    firstId: Id<'BlockedWordList'>,
  ): Promise<BlockedWordListVersion> {
    const known = this.versions.get(market.marketId);
    const next = { id: known?.id ?? firstId, version: (known?.version ?? 0) + 1 };
    this.versions.set(market.marketId, next);
    return Promise.resolve(next);
  }
}
