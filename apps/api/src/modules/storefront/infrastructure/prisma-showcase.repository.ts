import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  readRecurrence,
  UNREADABLE_RECURRENCE,
  storedRecurrence,
  type ShowcaseRecurrence,
} from '../domain/showcase-recurrence';
import {
  SHOWCASE_USES_READ_LIMIT,
  ITEM_ROLE_ORDER,
  type ShowcaseChange,
  type ShowcaseListRow,
  type ShowcasePlacementRow,
  type ShowcaseRecord,
  type ShowcaseRepository,
  type ShowcaseStamp,
  type ShowcaseUse,
  type ShowcaseVersionRecord,
  type ShowcaseVersionSummary,
  type ShowcaseHealthRow,
  type ShowcaseHiddenReason,
  type ShowcaseShown,
} from '../application/ports/showcase.repository';
import type {
  ItemRole,
  ShowcaseContent,
  ShowcaseItems,
  ShowcaseLayout,
  SourceKind,
  StoredShowcaseState,
} from '../domain/showcases';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);

const logger = new Logger('PrismaShowcaseRepository');
/** Ids already logged as unreadable by this process: one line each, not one per buyer read. */
const loggedUnreadable = new Set<string>();
const MAX_LOGGED_UNREADABLE = 1000;

/** The stored recurrence; a bad one hides the showcase from buyers and is logged once (id only). */
function recurrenceOf(id: string, stored: unknown): ShowcaseRecurrence | null {
  const read = readRecurrence(stored);
  if (read === UNREADABLE_RECURRENCE && !loggedUnreadable.has(id)) {
    if (loggedUnreadable.size >= MAX_LOGGED_UNREADABLE) loggedUnreadable.clear();
    loggedUnreadable.add(id);
    logger.warn({ msg: 'storefront.showcase-recurrence-unreadable', showcaseId: id });
  }
  return read;
}

/** The `recurrence` column's value: the JSON, or the database NULL. */
const jsonOf = (recurrence: ShowcaseRecurrence | null) =>
  recurrence === null ? Prisma.DbNull : storedRecurrence(recurrence);

interface ShowcaseRow {
  readonly id: string;
  readonly content: string;
  readonly internalName: string;
  readonly state: string;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly recurrence: unknown;
  readonly liveVersionId: string | null;
  readonly draftVersionId: string | null;
  readonly stateCounter: number;
  readonly rowVersion: number;
  readonly publishedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const toShowcase = (row: ShowcaseRow): ShowcaseRecord => ({
  id: row.id as Id<'StorefrontShowcase'>,
  content: row.content as ShowcaseContent,
  internalName: row.internalName,
  state: row.state as StoredShowcaseState,
  startsAt: maybeInstant(row.startsAt),
  endsAt: maybeInstant(row.endsAt),
  recurrence: recurrenceOf(row.id, row.recurrence),
  liveVersionId: row.liveVersionId as Id<'StorefrontShowcaseVersion'> | null,
  draftVersionId: row.draftVersionId as Id<'StorefrontShowcaseVersion'> | null,
  stateCounter: row.stateCounter,
  rowVersion: row.rowVersion,
  publishedAt: maybeInstant(row.publishedAt),
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

interface ItemRow {
  readonly role: string;
  readonly targetId: string;
  readonly position: number;
}

function itemsOf(rows: readonly ItemRow[]): ShowcaseItems {
  const by = (role: ItemRole) =>
    rows
      .filter((row) => row.role === role)
      .sort((a, b) => a.position - b.position)
      .map((row) => row.targetId);
  return { chosen: by('chosen'), pinned: by('pinned'), excluded: by('excluded') };
}

const toVersion = (row: {
  readonly id: string;
  readonly showcaseId: string;
  readonly versionNo: number;
  readonly layout: string;
  readonly sourceKind: string;
  readonly config: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly updatedBy: string;
  readonly publishedAt: Date | null;
  readonly publishedBy: string | null;
  readonly items: readonly ItemRow[];
}): ShowcaseVersionRecord => ({
  id: row.id as Id<'StorefrontShowcaseVersion'>,
  showcaseId: row.showcaseId as Id<'StorefrontShowcase'>,
  versionNo: row.versionNo,
  layout: row.layout as ShowcaseLayout,
  sourceKind: row.sourceKind as SourceKind,
  config: row.config,
  items: itemsOf(row.items),
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'>,
  publishedAt: maybeInstant(row.publishedAt),
  publishedBy: row.publishedBy as Id<'Account'> | null,
});

const ITEM_SELECT = { role: true, targetId: true, position: true } as const;

/** {@link ShowcaseRepository} on the `storefront` schema, scoped by `marketId` in every `where`. */
export class PrismaShowcaseRepository implements ShowcaseRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listShowcases(market: MarketContext, limit: number): Promise<readonly ShowcaseListRow[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.storefrontShowcase.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: {
        draftVersion: { select: { layout: true, sourceKind: true } },
        liveVersion: { select: { layout: true, sourceKind: true } },
      },
    });
    if (rows.length === 0) return [];
    const placements = await tx.storefrontShowcasePlacement.groupBy({
      by: ['showcaseId', 'versionState'],
      where: { marketId: market.marketId, showcaseId: { in: rows.map((row) => row.id) } },
      _count: { pageId: true },
    });
    // A page has at most one draft and one published version: a row per page and state.
    const count = (id: string, state: string) =>
      placements.find((entry) => entry.showcaseId === id && entry.versionState === state)?._count
        .pageId ?? 0;
    return rows.map((row) => {
      const shown = row.draftVersion ?? row.liveVersion;
      return {
        ...toShowcase(row),
        layout: (shown?.layout ?? null) as ShowcaseLayout | null,
        sourceKind: (shown?.sourceKind ?? null) as SourceKind | null,
        publishedPages: count(row.id, 'published'),
        draftPages: count(row.id, 'draft'),
      };
    });
  }

  async findShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>) {
    const row = await this.prisma.tx(market).storefrontShowcase.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toShowcase(row);
  }

  async findShowcases(market: MarketContext, ids: readonly Id<'StorefrontShowcase'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontShowcase.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toShowcase);
  }

  async lockShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>) {
    // Raising the row version takes the row lock until the unit ends and writes no other column,
    // so a lock never puts an older `updated_at` back over a change that committed first.
    const { count } = await this.prisma.tx(market).storefrontShowcase.updateMany({
      where: { marketId: market.marketId, id },
      data: { rowVersion: { increment: 1 } },
    });
    return count === 0 ? null : this.findShowcase(market, id);
  }

  async lockShowcases(market: MarketContext, ids: readonly Id<'StorefrontShowcase'>[]) {
    const found: ShowcaseRecord[] = [];
    // One row at a time, in id order: two units locking overlapping sets never deadlock.
    for (const id of [...new Set(ids)].sort()) {
      const row = await this.lockShowcase(market, id);
      if (row !== null) found.push(row);
    }
    return found;
  }

  async insertShowcase(market: MarketContext, showcase: ShowcaseRecord, by: Id<'Account'>) {
    await this.prisma.tx(market).storefrontShowcase.create({
      data: {
        id: showcase.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        content: showcase.content,
        internalName: showcase.internalName,
        state: showcase.state,
        startsAt: maybeDate(showcase.startsAt),
        endsAt: maybeDate(showcase.endsAt),
        recurrence: jsonOf(showcase.recurrence),
        liveVersionId: showcase.liveVersionId,
        draftVersionId: showcase.draftVersionId,
        stateCounter: showcase.stateCounter,
        rowVersion: showcase.rowVersion,
        publishedAt: maybeDate(showcase.publishedAt),
        createdAt: toDate(showcase.createdAt),
        createdBy: by,
        updatedAt: toDate(showcase.updatedAt),
        updatedBy: by,
      },
    });
  }

  async updateShowcase(
    market: MarketContext,
    id: Id<'StorefrontShowcase'>,
    change: ShowcaseChange,
    stamp: ShowcaseStamp,
  ) {
    await this.prisma.tx(market).storefrontShowcase.updateMany({
      where: { marketId: market.marketId, id },
      data: {
        ...(change.internalName !== undefined ? { internalName: change.internalName } : {}),
        ...(change.state !== undefined ? { state: change.state } : {}),
        ...(change.startsAt !== undefined ? { startsAt: maybeDate(change.startsAt) } : {}),
        ...(change.endsAt !== undefined ? { endsAt: maybeDate(change.endsAt) } : {}),
        ...(change.recurrence !== undefined ? { recurrence: jsonOf(change.recurrence) } : {}),
        ...(change.liveVersionId !== undefined ? { liveVersionId: change.liveVersionId } : {}),
        ...(change.draftVersionId !== undefined ? { draftVersionId: change.draftVersionId } : {}),
        ...(change.publishedAt !== undefined ? { publishedAt: maybeDate(change.publishedAt) } : {}),
        ...(change.bumpState === true ? { stateCounter: { increment: 1 } } : {}),
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
  }

  async findVersion(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
    id: Id<'StorefrontShowcaseVersion'>,
  ) {
    const row = await this.prisma.tx(market).storefrontShowcaseVersion.findFirst({
      where: { marketId: market.marketId, showcaseId, id },
      include: { items: { select: ITEM_SELECT } },
    });
    return row === null ? null : toVersion(row);
  }

  async versionsByIds(market: MarketContext, ids: readonly Id<'StorefrontShowcaseVersion'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontShowcaseVersion.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      include: { items: { select: ITEM_SELECT } },
    });
    return rows.map(toVersion);
  }

  async versions(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>, limit: number) {
    const rows = await this.prisma.tx(market).storefrontShowcaseVersion.findMany({
      where: { marketId: market.marketId, showcaseId },
      orderBy: [{ versionNo: 'desc' }],
      take: limit,
      select: {
        id: true,
        versionNo: true,
        layout: true,
        sourceKind: true,
        updatedAt: true,
        publishedAt: true,
      },
    });
    return rows.map((row): ShowcaseVersionSummary => ({
      id: row.id as Id<'StorefrontShowcaseVersion'>,
      versionNo: row.versionNo,
      layout: row.layout as ShowcaseLayout,
      sourceKind: row.sourceKind as SourceKind,
      updatedAt: toInstant(row.updatedAt),
      publishedAt: maybeInstant(row.publishedAt),
    }));
  }

  async lastVersionNo(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>) {
    const row = await this.prisma.tx(market).storefrontShowcaseVersion.findFirst({
      where: { marketId: market.marketId, showcaseId },
      orderBy: [{ versionNo: 'desc' }],
      select: { versionNo: true },
    });
    return row?.versionNo ?? 0;
  }

  private itemRows(
    market: MarketContext,
    showcaseId: string,
    versionId: string,
    content: ShowcaseContent,
    items: ShowcaseItems,
  ) {
    return ITEM_ROLE_ORDER.flatMap((role) =>
      items[role].map((targetId, position) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        showcaseId,
        versionId,
        role,
        targetType: content,
        targetId,
        position,
      })),
    );
  }

  async insertVersion(
    market: MarketContext,
    version: Parameters<ShowcaseRepository['insertVersion']>[1],
    stamp: ShowcaseStamp,
  ) {
    const tx = this.prisma.tx(market);
    await tx.storefrontShowcaseVersion.create({
      data: {
        id: version.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        showcaseId: version.showcaseId,
        versionNo: version.versionNo,
        layout: version.layout,
        sourceKind: version.sourceKind,
        config: version.config as never,
        createdAt: toDate(stamp.at),
        createdBy: stamp.by,
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
    const items = this.itemRows(
      market,
      version.showcaseId,
      version.id,
      version.content,
      version.items,
    );
    if (items.length > 0) await tx.storefrontShowcaseVersionItem.createMany({ data: items });
  }

  async updateDraftVersion(
    market: MarketContext,
    showcase: { readonly id: Id<'StorefrontShowcase'>; readonly content: ShowcaseContent },
    id: Id<'StorefrontShowcaseVersion'>,
    draft: Parameters<ShowcaseRepository['updateDraftVersion']>[3],
    stamp: ShowcaseStamp,
  ) {
    const tx = this.prisma.tx(market);
    await tx.storefrontShowcaseVersion.updateMany({
      where: { marketId: market.marketId, showcaseId: showcase.id, id, publishedAt: null },
      data: {
        layout: draft.layout,
        sourceKind: draft.sourceKind,
        config: draft.config as never,
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
    await tx.storefrontShowcaseVersionItem.deleteMany({
      where: { marketId: market.marketId, showcaseId: showcase.id, versionId: id },
    });
    const items = this.itemRows(market, showcase.id, id, showcase.content, draft.items);
    if (items.length > 0) await tx.storefrontShowcaseVersionItem.createMany({ data: items });
  }

  async markPublished(
    market: MarketContext,
    id: Id<'StorefrontShowcaseVersion'>,
    stamp: ShowcaseStamp,
  ) {
    await this.prisma.tx(market).storefrontShowcaseVersion.updateMany({
      where: { marketId: market.marketId, id, publishedAt: null },
      data: { publishedAt: toDate(stamp.at), publishedBy: stamp.by },
    });
  }

  async usesOf(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>) {
    const rows = await this.prisma.tx(market).storefrontShowcasePlacement.findMany({
      where: { marketId: market.marketId, showcaseId },
      orderBy: [
        { pageId: 'asc' },
        { versionState: 'asc' },
        { slotKey: 'asc' },
        { sortOrder: 'asc' },
      ],
      include: { page: { select: { kind: true, systemKey: true, slug: true, title: true } } },
      take: SHOWCASE_USES_READ_LIMIT,
    });
    return rows.map((row): ShowcaseUse => ({
      showcaseId: row.showcaseId as Id<'StorefrontShowcase'>,
      pageVersionId: row.pageVersionId as Id<'StorefrontPageVersion'>,
      versionState: row.versionState as 'draft' | 'published',
      slotKey: row.slotKey,
      placementId: row.placementId,
      sortOrder: row.sortOrder,
      enabled: row.enabled,
      pageId: row.pageId as Id<'StorefrontPage'>,
      pageKind: row.page.kind as 'system' | 'dynamic',
      systemKey: row.page.systemKey,
      slug: row.page.slug,
      pageTitle: row.page.title,
    }));
  }

  async isOnPublishedPage(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>) {
    const row = await this.prisma.tx(market).storefrontShowcasePlacement.findFirst({
      where: { marketId: market.marketId, showcaseId, versionState: 'published' },
      select: { id: true },
    });
    return row !== null;
  }

  async replacePagePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly ShowcasePlacementRow[],
    nextId: () => string,
  ) {
    const tx = this.prisma.tx(market);
    await tx.storefrontShowcasePlacement.deleteMany({
      where: { marketId: market.marketId, pageId },
    });
    if (rows.length === 0) return;
    await tx.storefrontShowcasePlacement.createMany({
      data: rows.map((row) => ({
        id: nextId(),
        marketId: market.marketId,
        tenantId: market.tenantId,
        showcaseId: row.showcaseId,
        pageId,
        pageVersionId: row.pageVersionId,
        versionState: row.versionState,
        slotKey: row.slotKey,
        placementId: row.placementId,
        sortOrder: row.sortOrder,
        enabled: row.enabled,
      })),
    });
  }

  async healthRows(market: MarketContext): Promise<readonly ShowcaseHealthRow[]> {
    const rows = await this.prisma.tx(market).storefrontShowcaseHealth.findMany({
      where: { marketId: market.marketId },
    });
    return rows.map((row) => ({
      showcaseId: row.showcaseId as Id<'StorefrontShowcase'>,
      versionId: row.versionId as Id<'StorefrontShowcaseVersion'>,
      stateCounter: row.stateCounter,
      shown: row.shown as ShowcaseShown,
      reason: row.reason as ShowcaseHiddenReason | null,
      itemCount: row.itemCount,
      checkedAt: Temporal.Instant.fromEpochMilliseconds(row.checkedAt.getTime()),
    }));
  }

  async replaceHealth(market: MarketContext, rows: readonly ShowcaseHealthRow[]): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.storefrontShowcaseHealth.deleteMany({ where: { marketId: market.marketId } });
    if (rows.length === 0) return;
    await tx.storefrontShowcaseHealth.createMany({
      data: rows.map((row) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        showcaseId: row.showcaseId,
        versionId: row.versionId,
        stateCounter: row.stateCounter,
        shown: row.shown,
        reason: row.reason,
        itemCount: row.itemCount,
        checkedAt: new Date(row.checkedAt.epochMilliseconds),
      })),
    });
  }
}
