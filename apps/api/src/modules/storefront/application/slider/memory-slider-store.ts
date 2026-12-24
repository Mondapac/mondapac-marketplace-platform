import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { SLIDER_LIMITS } from '../../domain/sliders';
import {
  sliderVersionKey,
  type NewSliderVersion,
  type SliderHealthRecord,
  type SliderPlacementRow,
  type SliderMoveRecord,
  type SliderRecord,
  type SliderStamp,
  type SliderStore,
  type SliderVersionRecord,
  type SliderVersionRef,
} from '../ports/slider.store';

interface Kept {
  readonly market: string;
  slider: SliderRecord;
  archived: boolean;
  readonly versions: SliderVersionRecord[];
  readonly off: Set<string>;
}

type SliderId = Id<'StorefrontSlider'>;

/** An in-memory slider store for specs, kept per Market like the real tables. */
export class MemorySliderStore implements SliderStore {
  readonly rows = new Map<string, Kept>();
  /** Market and page id -> the page's placements. */
  readonly placements = new Map<string, readonly SliderPlacementRow[]>();
  /** Market id -> its move of today's slides. */
  readonly moves = new Map<string, SliderMoveRecord>();
  /** Market and slider id -> what the health check keeps. */
  readonly health = new Map<string, SliderHealthRecord>();

  private active(market: MarketContext): Kept[] {
    return [...this.rows.values()].filter((row) => row.market === market.marketId && !row.archived);
  }
  private one(market: MarketContext, id: string): Kept | undefined {
    return this.active(market).find((row) => row.slider.id === id);
  }
  private update(market: MarketContext, id: string, stamp: SliderStamp, data: object) {
    const row = this.one(market, id);
    if (row === undefined) return Promise.reject(new Error('not locked'));
    row.slider = { ...row.slider, ...data, updatedAt: stamp.at, updatedBy: stamp.by };
    return Promise.resolve();
  }

  list(market: MarketContext) {
    const sliders = this.active(market).map((row) => row.slider);
    return Promise.resolve(sliders.sort((a, b) => (a.name + a.id < b.name + b.id ? -1 : 1)));
  }
  find(market: MarketContext, id: SliderId) {
    return Promise.resolve(this.one(market, id)?.slider ?? null);
  }
  findMany(market: MarketContext, ids: readonly SliderId[]) {
    return Promise.resolve(ids.flatMap((id) => this.one(market, id)?.slider ?? []));
  }
  isPlaced(market: MarketContext, id: SliderId) {
    return Promise.resolve(
      [...this.placements].some(
        ([key, rows]) =>
          key.startsWith(`${market.marketId}|`) && rows.some((row) => row.sliderId === id),
      ),
    );
  }
  placementsOf(market: MarketContext, id: SliderId, limit: number) {
    const rows = [...this.placements].flatMap(([key, placed]) => {
      const [marketId, pageId] = key.split('|');
      return marketId !== market.marketId
        ? []
        : placed
            .filter((row) => row.sliderId === id)
            .map((row) => ({ ...row, pageId: pageId as Id<'StorefrontPage'> }));
    });
    const rank = (row: SliderPlacementRow) => (row.versionState === 'published' ? 0 : 1);
    return Promise.resolve(rows.sort((a, b) => rank(a) - rank(b)).slice(0, limit));
  }
  shownOnPages(market: MarketContext, ids: readonly SliderId[]) {
    const wanted = new Set<string>(ids);
    const shown = new Set<string>();
    for (const [key, rows] of this.placements) {
      if (!key.startsWith(`${market.marketId}|`)) continue;
      for (const row of rows) {
        if (row.versionState === 'published' && row.enabled && wanted.has(row.sliderId)) {
          shown.add(row.sliderId);
        }
      }
    }
    return Promise.resolve(shown as ReadonlySet<string>);
  }
  healthOf(market: MarketContext, ids: readonly SliderId[]) {
    return Promise.resolve(
      new Map(
        ids.flatMap((id) => {
          const found = this.health.get(`${market.marketId}|${id}`);
          return found === undefined ? [] : [[id, found] as const];
        }),
      ) as ReadonlyMap<string, SliderHealthRecord>,
    );
  }
  saveHealth(market: MarketContext, id: SliderId, health: SliderHealthRecord) {
    this.health.set(`${market.marketId}|${id}`, { ...health, rungKeys: [...health.rungKeys] });
    return Promise.resolve();
  }
  replacePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly SliderPlacementRow[],
  ) {
    this.placements.set(`${market.marketId}|${pageId}`, rows);
    return Promise.resolve();
  }
  lock(market: MarketContext, id: SliderId) {
    return this.find(market, id);
  }
  versions(market: MarketContext, refs: readonly SliderVersionRef[]) {
    const found = new Map<string, SliderVersionRecord>();
    for (const ref of refs) {
      const versions = this.one(market, ref.sliderId)?.versions ?? [];
      const record = versions.find((entry) => entry.version === ref.version);
      if (record !== undefined) found.set(sliderVersionKey(ref), record);
    }
    return Promise.resolve(found);
  }
  published(market: MarketContext, id: SliderId, limit: number) {
    const versions = this.one(market, id)?.versions ?? [];
    return Promise.resolve(
      versions
        .filter((entry) => entry.kind === 'published')
        .reverse()
        .slice(0, limit),
    );
  }
  slidesOff(market: MarketContext, ids: readonly SliderId[]) {
    return Promise.resolve(new Map(ids.map((id) => [id, new Set(this.one(market, id)?.off)])));
  }
  create(
    market: MarketContext,
    slider: { readonly id: SliderId; readonly name: string },
    first: NewSliderVersion,
  ): Promise<'created' | 'full' | 'busy'> {
    if (this.active(market).length >= SLIDER_LIMITS.sliders) return Promise.resolve('full');
    this.rows.set(slider.id, {
      market: market.marketId,
      archived: false,
      versions: [first],
      off: new Set(),
      slider: {
        ...slider,
        version: first.version,
        publishedVersion: null,
        pausedAt: null,
        submittedVersion: null,
        submittedAt: null,
        submittedBy: null,
        updatedAt: first.changedAt,
        updatedBy: first.changedBy,
      },
    });
    return Promise.resolve('created');
  }
  append(market: MarketContext, id: SliderId, record: NewSliderVersion) {
    const row = this.one(market, id);
    row?.versions.push(record);
    const published = record.kind === 'published';
    if (row !== undefined && published) {
      const kept = new Set(record.document.slides.map((slide) => slide.id));
      for (const slideId of row.off) if (!kept.has(slideId)) row.off.delete(slideId);
    }
    return this.update(
      market,
      id,
      { at: record.changedAt, by: record.changedBy },
      {
        version: record.version,
        ...(published ? { publishedVersion: record.version } : {}),
      },
    );
  }
  rename(market: MarketContext, id: SliderId, name: string, stamp: SliderStamp) {
    return this.update(market, id, stamp, { name });
  }
  submit(market: MarketContext, id: SliderId, version: number, stamp: SliderStamp) {
    return this.update(market, id, stamp, {
      submittedVersion: version,
      submittedAt: stamp.at,
      submittedBy: stamp.by,
    });
  }
  setPaused(market: MarketContext, id: SliderId, paused: boolean, stamp: SliderStamp) {
    return this.update(market, id, stamp, { pausedAt: paused ? stamp.at : null });
  }
  switchSlide(
    market: MarketContext,
    id: SliderId,
    slideId: string,
    on: boolean,
    stamp: SliderStamp,
  ) {
    const off = this.one(market, id)?.off;
    if (on) off?.delete(slideId);
    else off?.add(slideId);
    return this.update(market, id, stamp, {});
  }
  async archive(market: MarketContext, id: SliderId, stamp: SliderStamp) {
    await this.update(market, id, stamp, {});
    this.one(market, id)!.archived = true;
  }
  moveOf(market: MarketContext) {
    return Promise.resolve(this.moves.get(market.marketId) ?? null);
  }
  claimMove(market: MarketContext, record: SliderMoveRecord) {
    if (this.moves.has(market.marketId)) return Promise.resolve(false);
    this.moves.set(market.marketId, record);
    return Promise.resolve(true);
  }
}
