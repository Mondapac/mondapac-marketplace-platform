import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  ShowcaseHealthRow,
  ShowcaseChange,
  ShowcaseListRow,
  ShowcasePlacementRow,
  ShowcaseRecord,
  ShowcaseRepository,
  ShowcaseStamp,
  ShowcaseUse,
  ShowcaseVersionRecord,
  ShowcaseVersionSummary,
} from '../ports/showcase.repository';

type Stored = ShowcaseRecord & { readonly marketId: string };
type StoredVersion = ShowcaseVersionRecord & { readonly marketId: string };
type StoredPlacement = ShowcasePlacementRow & {
  readonly marketId: string;
  readonly pageId: Id<'StorefrontPage'>;
};

/** A stored row without the Market it is kept under. */
function withoutMarket<T extends { readonly marketId: string }>(row: T): Omit<T, 'marketId'> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'marketId')) as Omit<
    T,
    'marketId'
  >;
}

/** The facts of a page that "Used on" shows; tests that read them register the page. */
export interface InMemoryShowcasePage {
  readonly pageKind: 'system' | 'dynamic';
  readonly systemKey: string | null;
  readonly slug: string | null;
  readonly pageTitle: string;
}

/**
 * The showcase repository in memory, for use case tests. Like the database it keeps a Market's
 * rows apart, refuses a change to a published version and caps a page version at 8 showcases.
 */
export class InMemoryShowcases implements ShowcaseRepository {
  readonly showcases = new Map<string, Stored>();
  readonly versionRows = new Map<string, StoredVersion>();
  placements: StoredPlacement[] = [];
  readonly pages = new Map<string, InMemoryShowcasePage>();
  locks = 0;

  private mine(market: MarketContext, id: string): Stored | null {
    const row = this.showcases.get(id);
    return row !== undefined && row.marketId === market.marketId ? row : null;
  }

  private strip(row: Stored): ShowcaseRecord {
    return withoutMarket(row);
  }

  listShowcases(market: MarketContext, limit: number): Promise<readonly ShowcaseListRow[]> {
    return Promise.resolve().then(() => {
      return [...this.showcases.values()]
        .filter((row) => row.marketId === market.marketId)
        .sort((a, b) => Temporal.Instant.compare(b.updatedAt, a.updatedAt))
        .slice(0, limit)
        .map((row) => {
          const version = this.versionRows.get(row.draftVersionId ?? row.liveVersionId ?? '');
          const pagesIn = (state: 'draft' | 'published') =>
            new Set(
              this.placements
                .filter((p) => p.showcaseId === row.id && p.versionState === state)
                .map((p) => p.pageId),
            ).size;
          return {
            ...this.strip(row),
            layout: version?.layout ?? null,
            sourceKind: version?.sourceKind ?? null,
            publishedPages: pagesIn('published'),
            draftPages: pagesIn('draft'),
          };
        });
    });
  }

  findShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>) {
    return Promise.resolve().then(() => {
      const row = this.mine(market, id);
      return row === null ? null : this.strip(row);
    });
  }

  findShowcases(market: MarketContext, ids: readonly Id<'StorefrontShowcase'>[]) {
    return Promise.resolve().then(() => {
      return ids.flatMap((id) => {
        const row = this.mine(market, id);
        return row === null ? [] : [this.strip(row)];
      });
    });
  }

  lockShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>) {
    return Promise.resolve().then(() => {
      this.locks += 1;
      this.raiseRowVersion(market, id);
      return this.findShowcase(market, id);
    });
  }

  lockShowcases(market: MarketContext, ids: readonly Id<'StorefrontShowcase'>[]) {
    return Promise.resolve().then(() => {
      this.locks += 1;
      const sorted = [...new Set(ids)].sort();
      for (const id of sorted) this.raiseRowVersion(market, id);
      return this.findShowcases(market, sorted);
    });
  }

  /** Like the database: every lock raises the row's version. */
  private raiseRowVersion(market: MarketContext, id: Id<'StorefrontShowcase'>): void {
    const row = this.mine(market, id);
    if (row !== null) this.showcases.set(id, { ...row, rowVersion: row.rowVersion + 1 });
  }

  insertShowcase(market: MarketContext, showcase: ShowcaseRecord): Promise<void> {
    return Promise.resolve().then(() => {
      this.showcases.set(showcase.id, { ...showcase, marketId: market.marketId });
    });
  }

  updateShowcase(
    market: MarketContext,
    id: Id<'StorefrontShowcase'>,
    change: ShowcaseChange,
    stamp: ShowcaseStamp,
  ): Promise<void> {
    return Promise.resolve().then(() => {
      const row = this.mine(market, id);
      if (row === null) throw new Error('showcase not found');
      const { bumpState, ...fields } = change;
      this.showcases.set(id, {
        ...row,
        ...fields,
        stateCounter: row.stateCounter + (bumpState === true ? 1 : 0),
        updatedAt: stamp.at,
      });
    });
  }

  private version(market: MarketContext, id: string): StoredVersion | null {
    const row = this.versionRows.get(id);
    return row !== undefined && row.marketId === market.marketId ? row : null;
  }

  private stripVersion(row: StoredVersion): ShowcaseVersionRecord {
    return withoutMarket(row);
  }

  findVersion(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
    id: Id<'StorefrontShowcaseVersion'>,
  ) {
    return Promise.resolve().then(() => {
      const row = this.version(market, id);
      return row === null || row.showcaseId !== showcaseId ? null : this.stripVersion(row);
    });
  }

  versionsByIds(market: MarketContext, ids: readonly Id<'StorefrontShowcaseVersion'>[]) {
    return Promise.resolve().then(() => {
      return ids.flatMap((id) => {
        const row = this.version(market, id);
        return row === null ? [] : [this.stripVersion(row)];
      });
    });
  }

  versions(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
    limit: number,
  ): Promise<readonly ShowcaseVersionSummary[]> {
    return Promise.resolve().then(() => {
      return [...this.versionRows.values()]
        .filter((row) => row.marketId === market.marketId && row.showcaseId === showcaseId)
        .sort((a, b) => b.versionNo - a.versionNo)
        .slice(0, limit)
        .map(({ id, versionNo, layout, sourceKind, updatedAt, publishedAt }) => ({
          id,
          versionNo,
          layout,
          sourceKind,
          updatedAt,
          publishedAt,
        }));
    });
  }

  lastVersionNo(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>) {
    return Promise.resolve().then(() => {
      return Math.max(
        0,
        ...[...this.versionRows.values()]
          .filter((row) => row.marketId === market.marketId && row.showcaseId === showcaseId)
          .map((row) => row.versionNo),
      );
    });
  }

  insertVersion(
    market: MarketContext,
    version: Parameters<ShowcaseRepository['insertVersion']>[1],
    stamp: ShowcaseStamp,
  ): Promise<void> {
    return Promise.resolve().then(() => {
      this.versionRows.set(version.id, {
        id: version.id,
        showcaseId: version.showcaseId,
        versionNo: version.versionNo,
        layout: version.layout,
        sourceKind: version.sourceKind,
        items: version.items,
        config: structuredClone(version.config),
        marketId: market.marketId,
        createdAt: stamp.at,
        updatedAt: stamp.at,
        updatedBy: stamp.by,
        publishedAt: null,
        publishedBy: null,
      });
    });
  }

  updateDraftVersion(
    market: MarketContext,
    showcase: { readonly id: Id<'StorefrontShowcase'> },
    id: Id<'StorefrontShowcaseVersion'>,
    draft: Parameters<ShowcaseRepository['updateDraftVersion']>[3],
    stamp: ShowcaseStamp,
  ): Promise<void> {
    return Promise.resolve().then(() => {
      const row = this.version(market, id);
      if (row === null || row.showcaseId !== showcase.id) throw new Error('version not found');
      if (row.publishedAt !== null) throw new Error('a published showcase version is final');
      this.versionRows.set(id, {
        ...row,
        ...draft,
        config: structuredClone(draft.config),
        updatedAt: stamp.at,
        updatedBy: stamp.by,
      });
    });
  }

  markPublished(
    market: MarketContext,
    id: Id<'StorefrontShowcaseVersion'>,
    stamp: ShowcaseStamp,
  ): Promise<void> {
    return Promise.resolve().then(() => {
      const row = this.version(market, id);
      if (row === null) throw new Error('version not found');
      if (row.publishedAt !== null) throw new Error('a published showcase version is final');
      this.versionRows.set(id, { ...row, publishedAt: stamp.at, publishedBy: stamp.by });
    });
  }

  usesOf(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
  ): Promise<readonly ShowcaseUse[]> {
    return Promise.resolve().then(() => {
      return this.placements
        .filter((p) => p.marketId === market.marketId && p.showcaseId === showcaseId)
        .map((stored) => withoutMarket(stored))
        .map((row) => ({
          ...row,
          ...(this.pages.get(row.pageId) ?? {
            pageKind: 'dynamic' as const,
            systemKey: null,
            slug: 'page',
            pageTitle: 'Page',
          }),
        }));
    });
  }

  isOnPublishedPage(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>) {
    return Promise.resolve().then(() => {
      return this.placements.some(
        (p) =>
          p.marketId === market.marketId &&
          p.showcaseId === showcaseId &&
          p.versionState === 'published',
      );
    });
  }

  replacePagePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly ShowcasePlacementRow[],
  ): Promise<void> {
    return Promise.resolve().then(() => {
      const perVersion = new Map<string, number>();
      for (const row of rows) {
        const count = (perVersion.get(row.pageVersionId) ?? 0) + 1;
        if (count > 8) throw new Error('more than 8 showcases on one page version');
        perVersion.set(row.pageVersionId, count);
      }
      this.placements = [
        ...this.placements.filter((p) => !(p.marketId === market.marketId && p.pageId === pageId)),
        ...rows.map((row) => ({ ...row, marketId: market.marketId, pageId })),
      ];
    });
  }

  readonly healthMarkets = new Map<string, ShowcaseHealthRow[]>();

  healthRows(market: MarketContext): Promise<readonly ShowcaseHealthRow[]> {
    return Promise.resolve(this.healthMarkets.get(market.marketId) ?? []);
  }

  replaceHealth(market: MarketContext, rows: readonly ShowcaseHealthRow[]): Promise<void> {
    return Promise.resolve().then(() => {
      for (const row of rows) {
        const stored = this.showcases.get(row.showcaseId);
        if (stored === undefined || stored.marketId !== market.marketId) {
          throw new Error('health row for an unknown showcase');
        }
      }
      this.healthMarkets.set(market.marketId, [...rows]);
    });
  }
}
