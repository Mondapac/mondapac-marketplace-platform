import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  sliderVersionKey,
  type NewSliderVersion,
  type SliderPagePlacement,
  type SliderPlacementRow,
  type SliderRecord,
  type SliderHealthRecord,
  type SliderMoveRecord,
  type SliderStamp,
  type SliderStore,
  type SliderVersionKind,
  type SliderVersionRecord,
  type SliderVersionRef,
} from '../application/ports/slider.store';
import { libraryImageOf } from '../application/slide-images/slide-image';
import { readStoredSlider, SLIDER_LIMITS, sliderPictures } from '../domain/sliders';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface SliderRow {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly publishedVersion: number | null;
  readonly pausedAt: Date | null;
  readonly submittedVersion: number | null;
  readonly submittedAt: Date | null;
  readonly submittedBy: string | null;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

const sliderOf = (row: SliderRow): SliderRecord => ({
  id: row.id as Id<'StorefrontSlider'>,
  name: row.name,
  version: row.version,
  publishedVersion: row.publishedVersion,
  pausedAt: row.pausedAt === null ? null : toInstant(row.pausedAt),
  submittedVersion: row.submittedVersion,
  submittedAt: row.submittedAt === null ? null : toInstant(row.submittedAt),
  submittedBy: row.submittedBy as Id<'Account'> | null,
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'>,
});

interface VersionRow {
  readonly version: number;
  readonly kind: string;
  readonly document: unknown;
  readonly restoredFrom: number | null;
  readonly changedAt: Date;
  readonly changedBy: string;
}

/** A row read back: its document is checked again, so a row written outside the use case is never served. */
const versionOf = (row: VersionRow): SliderVersionRecord => ({
  version: row.version,
  kind: row.kind as SliderVersionKind,
  document: readStoredSlider(row.document),
  restoredFrom: row.restoredFrom,
  changedAt: toInstant(row.changedAt),
  changedBy: row.changedBy as Id<'Account'>,
});

/**
 * {@link SliderStore} on `storefront.sliders`, `slider_versions`, `slider_slide_states` and
 * `slider_images` (migration `20261223184000_storefront_sliders`) and `slider_placements`
 * (`20261223201000_storefront_slider_placements`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`.
 */
export class PrismaSliderStore implements SliderStore {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly SliderRecord[]> {
    const rows = await this.prisma.tx(market).storefrontSlider.findMany({
      where: { marketId: market.marketId, archivedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: SLIDER_LIMITS.sliders,
    });
    return rows.map(sliderOf);
  }

  async find(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<SliderRecord | null> {
    const row = await this.prisma.tx(market).storefrontSlider.findFirst({
      where: { marketId: market.marketId, id, archivedAt: null },
    });
    return row === null ? null : sliderOf(row);
  }

  async findMany(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<readonly SliderRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontSlider.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] }, archivedAt: null },
      take: ids.length,
    });
    const byId = new Map(rows.map((row) => [row.id, sliderOf(row)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async isPlaced(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<boolean> {
    const row = await this.prisma.tx(market).storefrontSliderPlacement.findFirst({
      where: { marketId: market.marketId, sliderId: id },
      select: { pageId: true },
    });
    return row !== null;
  }

  async placementsOf(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    limit: number,
  ): Promise<readonly SliderPagePlacement[]> {
    const rows = await this.prisma.tx(market).storefrontSliderPlacement.findMany({
      where: { marketId: market.marketId, sliderId: id },
      // 'published' sorts after 'draft', so descending puts what buyers see first.
      orderBy: [{ versionState: 'desc' }, { pageVersionId: 'asc' }, { placementId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      pageId: row.pageId as Id<'StorefrontPage'>,
      sliderId: row.sliderId as Id<'StorefrontSlider'>,
      pageVersionId: row.pageVersionId as Id<'StorefrontPageVersion'>,
      versionState: row.versionState as SliderPlacementRow['versionState'],
      slotKey: row.slotKey,
      placementId: row.placementId,
      sortOrder: row.sortOrder,
      enabled: row.enabled,
    }));
  }

  async shownOnPages(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.tx(market).storefrontSliderPlacement.findMany({
      where: {
        marketId: market.marketId,
        sliderId: { in: [...ids] },
        versionState: 'published',
        enabled: true,
      },
      select: { sliderId: true },
      distinct: ['sliderId'],
    });
    return new Set(rows.map((row) => row.sliderId));
  }

  async healthOf(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlyMap<string, SliderHealthRecord>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.tx(market).storefrontSliderHealth.findMany({
      where: { marketId: market.marketId, sliderId: { in: [...ids] } },
      select: { sliderId: true, rungKeys: true, alertCount: true, checkedAt: true },
    });
    return new Map(
      rows.map((row) => [
        row.sliderId,
        { rungKeys: row.rungKeys, alertCount: row.alertCount, checkedAt: toInstant(row.checkedAt) },
      ]),
    );
  }

  async saveHealth(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    health: SliderHealthRecord,
  ): Promise<void> {
    const values = {
      rungKeys: [...health.rungKeys],
      alertCount: health.alertCount,
      checkedAt: toDate(health.checkedAt),
    };
    // The market guard takes no compound key, so no upsert: the slider's lock makes the two steps
    // safe (a second check waits for it).
    const tx = this.prisma.tx(market);
    const { count } = await tx.storefrontSliderHealth.updateMany({
      where: { marketId: market.marketId, sliderId: id },
      data: values,
    });
    if (count === 0) {
      await tx.storefrontSliderHealth.create({
        data: { marketId: market.marketId, tenantId: market.tenantId, sliderId: id, ...values },
      });
    }
  }

  async replacePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly SliderPlacementRow[],
  ): Promise<void> {
    const placements = this.prisma.tx(market).storefrontSliderPlacement;
    await placements.deleteMany({ where: { marketId: market.marketId, pageId } });
    if (rows.length === 0) return;
    await placements.createMany({
      data: rows.map((row) => ({
        ...row,
        marketId: market.marketId,
        tenantId: market.tenantId,
        pageId,
      })),
    });
  }

  async lock(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<SliderRecord | null> {
    // The update waits for a unit that holds the row, then checks the row as that unit left it. It
    // changes no value: only a real change (`update`) raises the row version.
    const locked = await this.prisma.tx(market).storefrontSlider.updateMany({
      where: { marketId: market.marketId, id, archivedAt: null },
      data: { rowVersion: { increment: 0 } },
    });
    return locked.count === 1 ? this.find(market, id) : null;
  }

  async versions(
    market: MarketContext,
    refs: readonly SliderVersionRef[],
  ): Promise<ReadonlyMap<string, SliderVersionRecord>> {
    if (refs.length === 0) return new Map();
    const rows = await this.prisma.tx(market).storefrontSliderVersion.findMany({
      where: {
        marketId: market.marketId,
        OR: refs.map(({ sliderId, version }) => ({ sliderId, version })),
      },
      take: refs.length,
    });
    return new Map(
      rows.map((row) => [
        sliderVersionKey({
          sliderId: row.sliderId as Id<'StorefrontSlider'>,
          version: row.version,
        }),
        versionOf(row),
      ]),
    );
  }

  async published(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    limit: number,
  ): Promise<readonly SliderVersionRecord[]> {
    const rows = await this.prisma.tx(market).storefrontSliderVersion.findMany({
      where: { marketId: market.marketId, sliderId: id, kind: 'published' },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map(versionOf);
  }

  async slidesOff(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    const off = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
    if (ids.length === 0) return off;
    const rows = await this.prisma.tx(market).storefrontSliderSlideState.findMany({
      where: { marketId: market.marketId, sliderId: { in: [...ids] } },
      select: { sliderId: true, slideId: true },
      // A slider keeps switches of its published slides only.
      take: ids.length * SLIDER_LIMITS.slides,
    });
    for (const row of rows) off.get(row.sliderId)?.add(row.slideId);
    return off;
  }

  async create(
    market: MarketContext,
    slider: { readonly id: Id<'StorefrontSlider'>; readonly name: string },
    first: NewSliderVersion,
  ): Promise<'created' | 'full' | 'busy'> {
    const tx = this.prisma.tx(market);
    const taken = await tx.storefrontSlider.findMany({
      where: { marketId: market.marketId, archivedAt: null },
      select: { slot: true },
      take: SLIDER_LIMITS.sliders,
    });
    const used = new Set(taken.map((row) => row.slot));
    const slot = Array.from({ length: SLIDER_LIMITS.sliders }, (_, index) => index + 1).find(
      (place) => !used.has(place),
    );
    if (slot === undefined) return 'full';
    const at = toDate(first.changedAt);
    // Another unit that takes the same place first leaves this insert with no row.
    const created = await tx.storefrontSlider.createMany({
      data: [
        {
          id: slider.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          name: slider.name,
          slot,
          version: first.version,
          createdAt: at,
          createdBy: first.changedBy,
          updatedAt: at,
          updatedBy: first.changedBy,
          rowVersion: 1,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count !== 1) return 'busy';
    await this.insertVersion(market, slider.id, first);
    return 'created';
  }

  async append(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    record: NewSliderVersion,
  ): Promise<void> {
    await this.insertVersion(market, id, record);
    const published = record.kind === 'published';
    await this.update(
      market,
      id,
      { at: record.changedAt, by: record.changedBy },
      {
        version: record.version,
        ...(published ? { publishedVersion: record.version } : {}),
      },
    );
    if (published) {
      await this.prisma.tx(market).storefrontSliderSlideState.deleteMany({
        where: {
          marketId: market.marketId,
          sliderId: id,
          slideId: { notIn: record.document.slides.map((slide) => slide.id) },
        },
      });
    }
  }

  rename(market: MarketContext, id: Id<'StorefrontSlider'>, name: string, stamp: SliderStamp) {
    return this.update(market, id, stamp, { name });
  }

  submit(market: MarketContext, id: Id<'StorefrontSlider'>, version: number, stamp: SliderStamp) {
    return this.update(market, id, stamp, {
      submittedVersion: version,
      submittedAt: toDate(stamp.at),
      submittedBy: stamp.by,
    });
  }

  setPaused(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    paused: boolean,
    stamp: SliderStamp,
  ) {
    return this.update(market, id, stamp, { pausedAt: paused ? toDate(stamp.at) : null });
  }

  async switchSlide(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    slideId: string,
    on: boolean,
    stamp: SliderStamp,
  ): Promise<void> {
    const states = this.prisma.tx(market).storefrontSliderSlideState;
    if (on) {
      await states.deleteMany({ where: { marketId: market.marketId, sliderId: id, slideId } });
    } else {
      await states.createMany({
        data: [
          {
            marketId: market.marketId,
            sliderId: id,
            slideId,
            tenantId: market.tenantId,
            changedAt: toDate(stamp.at),
            changedBy: stamp.by,
          },
        ],
        skipDuplicates: true,
      });
    }
    await this.update(market, id, stamp, {});
  }

  archive(market: MarketContext, id: Id<'StorefrontSlider'>, stamp: SliderStamp) {
    return this.update(market, id, stamp, { archivedAt: toDate(stamp.at) });
  }

  async moveOf(market: MarketContext): Promise<SliderMoveRecord | null> {
    const row = await this.prisma.tx(market).storefrontSliderMove.findFirst({
      where: { marketId: market.marketId },
    });
    return row === null
      ? null
      : {
          homeSliderId: row.homeSliderId as Id<'StorefrontSlider'> | null,
          homeVersionNo: row.homeVersionNo,
          sliderCount: row.sliderCount,
          slideCount: row.slideCount,
          skippedCount: row.skippedCount,
          movedAt: toInstant(row.movedAt),
        };
  }

  async claimMove(market: MarketContext, record: SliderMoveRecord): Promise<boolean> {
    // The primary key is the Market: a second insert waits for the first unit, then adds no row.
    const created = await this.prisma.tx(market).storefrontSliderMove.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          homeSliderId: record.homeSliderId,
          homeVersionNo: record.homeVersionNo,
          sliderCount: record.sliderCount,
          slideCount: record.slideCount,
          skippedCount: record.skippedCount,
          movedAt: toDate(record.movedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  /** Changes the slider's row, which the unit holds; a row that is gone fails the unit. */
  private async update(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    stamp: SliderStamp,
    data: {
      readonly name?: string;
      readonly version?: number;
      readonly publishedVersion?: number;
      readonly submittedVersion?: number;
      readonly submittedAt?: Date;
      readonly submittedBy?: string;
      readonly pausedAt?: Date | null;
      readonly archivedAt?: Date;
    },
  ): Promise<void> {
    const changed = await this.prisma.tx(market).storefrontSlider.updateMany({
      where: { marketId: market.marketId, id, archivedAt: null },
      data: {
        ...data,
        rowVersion: { increment: 1 },
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
    if (changed.count !== 1) throw new Error('storefront.slider: the slider is not locked');
  }

  /** The version and its library pictures; the primary key refuses a version that exists. */
  private async insertVersion(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    record: NewSliderVersion,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const key = {
      marketId: market.marketId,
      sliderId: id,
      version: record.version,
      tenantId: market.tenantId,
    };
    await tx.storefrontSliderVersion.createMany({
      data: [
        {
          ...key,
          kind: record.kind,
          document: record.document as unknown as object,
          restoredFrom: record.restoredFrom,
          changedAt: toDate(record.changedAt),
          changedBy: record.changedBy,
        },
      ],
    });
    const images = new Set(
      sliderPictures(record.document).flatMap(({ ref }) => libraryImageOf(ref) ?? []),
    );
    if (images.size > 0) {
      await tx.storefrontSliderImage.createMany({
        data: [...images].map((imageId) => ({ ...key, imageId })),
      });
    }
  }
}
