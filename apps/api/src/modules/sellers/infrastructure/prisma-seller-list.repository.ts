import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ListCounts,
  ListedSeller,
  ListPageQuery,
  SearchCandidates,
  SellerListRepository,
} from '../application/ports/seller-list.repository';
import { SELLER_FILE_ORIGINS } from '../domain/seller-file';
import { LIST_KINDS, type FileTab, type ListKind, type ListSearch } from '../domain/seller-list';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * The store-name order of the super list (list 15) on the `(market_id, store_name_key)` index: a
 * file with no name yet sorts after every name A to Z (PostgreSQL's default, NULLS LAST on ASC),
 * and before them Z to A. The seller id breaks a tie.
 */
const byName = (direction: 'asc' | 'desc'): Prisma.SellersSellerFileOrderByWithRelationInput[] => [
  { storeNameKey: direction },
  { sellerId: direction },
];

const asArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** The upper bound of a prefix range on a `COLLATE "C"` key (data design A6, A7). */
const PREFIX_END = '\u{10FFFF}';

/**
 * The clear columns of a file the list reads (Hassan M4): no ciphertext column is selected. The
 * saved address is only tested for presence (`addressPresence`, a `NOT NULL` filter that selects
 * the id), so `address_ciphertext` itself never leaves the database.
 */
const FILE_SELECT = {
  sellerId: true,
  origin: true,
  storeName: true,
  draftSlug: true,
  serviceAreaCode: true,
  operatingTimezone: true,
  draftComplete: true,
  approvedRevisionId: true,
  changesRevisionId: true,
  createdAt: true,
  lastChangedAt: true,
  /** Only the ids and the main flag: the list shows the main activity and how many there are. */
  businessActivities: { select: { activityId: true, isMain: true } },
} as const;

/** The activity filter on a file: a business activity id, `none` for no activity, or no filter. */
function activityWhere(activityId: string | null | undefined): Prisma.SellersSellerFileWhereInput {
  if (activityId === null || activityId === undefined) return {};
  return activityId === 'none'
    ? { businessActivities: { none: {} } }
    : { businessActivities: { some: { activityId } } };
}

type FileRow = Prisma.SellersSellerFileGetPayload<{ select: typeof FILE_SELECT }>;

interface PendingRow {
  readonly id: string;
  readonly sellerId: string;
  readonly kind: string;
  readonly revisionNo: number;
  readonly createdAt: Date;
  readonly reviewDueAt: Date | null;
}

function kindOf(value: string): ListKind {
  if (!(LIST_KINDS as readonly string[]).includes(value)) {
    throw new Error('sellers.business_file_revisions holds an invalid kind');
  }
  return value as ListKind;
}

function originOf(value: string): 'self' | 'invitation' {
  if (!(SELLER_FILE_ORIGINS as readonly string[]).includes(value)) {
    throw new Error('sellers.seller_files holds an invalid origin');
  }
  return value as 'self' | 'invitation';
}

/**
 * {@link SellerListRepository} on `sellers`' own tables (data design A3 to A8). Every statement
 * goes through `PrismaService.tx(market)` with `marketId` at the top level of `where`, selects
 * clear columns only, and reads in a bounded page (`take`), never a whole table. The slug of a
 * page is one more statement for its ids, and the pending submissions of a page one more: three
 * statements a page, whatever its length (no N+1).
 */
export class PrismaSellerListRepository implements SellerListRepository {
  constructor(private readonly prisma: PrismaService) {}

  async awaitingReview(
    market: MarketContext,
    query: ListPageQuery,
  ): Promise<readonly ListedSeller[]> {
    const tx = this.prisma.tx(market);
    const cursor =
      query.order === undefined && query.after?.tab === 'awaiting-review' ? query.after : null;
    const after = cursor === null ? null : toDate(cursor.createdAt);
    const where: Prisma.SellersBusinessFileRevisionWhereInput = {
      ...this.awaitingWhere(market, query),
      ...(cursor === null
        ? {}
        : {
            OR: [
              { createdAt: { gt: after! } },
              { createdAt: after!, id: { gt: cursor.revisionId } },
            ],
          }),
    };
    const order = query.order;
    const orderBy: Prisma.SellersBusinessFileRevisionOrderByWithRelationInput[] =
      order === undefined
        ? [{ createdAt: 'asc' }, { id: 'asc' }]
        : order.key === 'name'
          ? [{ sellerFile: { storeNameKey: order.direction } }, { sellerId: order.direction }]
          : // One without a due time (older than the column, or none was promised) is never left
            // behind the others. One pending submission per seller (a partial unique index): the
            // seller id breaks a tie.
            [
              {
                reviewDueAt: {
                  sort: order.direction,
                  nulls: order.direction === 'asc' ? 'first' : 'last',
                },
              },
              { createdAt: order.direction },
              { sellerId: order.direction },
            ];
    const revisions = await tx.sellersBusinessFileRevision.findMany({
      where,
      orderBy,
      ...(order === undefined ? {} : { skip: query.offset ?? 0 }),
      take: query.take,
      select: {
        id: true,
        sellerId: true,
        kind: true,
        revisionNo: true,
        createdAt: true,
        reviewDueAt: true,
        sellerFile: { select: FILE_SELECT },
      },
    });
    const addresses = await this.addressPresence(
      market,
      revisions.map((revision) => revision.sellerId),
    );
    const slugs = await this.heldSlugs(
      market,
      revisions.map((revision) => revision.sellerId),
    );
    return revisions.map((revision) =>
      listed(revision.sellerFile, {
        heldSlug: slugs.get(revision.sellerId) ?? null,
        hasAddress: addresses.has(revision.sellerId),
        pending: revision,
      }),
    );
  }

  async incomplete(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    const cursor =
      query.order === undefined && query.after?.tab === 'incomplete' ? query.after : null;
    const changed = cursor === null ? null : toDate(cursor.changedAt);
    const where = this.incompleteWhere(market, query);
    const order = query.order;
    return this.files(
      market,
      cursor === null
        ? where
        : {
            ...where,
            AND: [
              ...asArray(where.AND),
              {
                OR: [
                  { lastChangedAt: { lt: changed! } },
                  { lastChangedAt: changed!, sellerId: { lt: cursor.sellerId } },
                ],
              },
            ],
          },
      order === undefined
        ? // Descending on both keys so the partial index (market_id, last_changed_at, seller_id)
          // WHERE approved_revision_id IS NULL is scanned backwards (data design A4).
          [{ lastChangedAt: 'desc' }, { sellerId: 'desc' }]
        : order.key === 'name'
          ? byName(order.direction)
          : [{ lastChangedAt: order.direction }, { sellerId: order.direction }],
      query.take,
      order === undefined ? 0 : (query.offset ?? 0),
    );
  }

  changesNeeded(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    return this.newestFirst(market, query, 'changes-needed', this.changesWhere(market, query));
  }

  all(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    return this.newestFirst(market, query, 'all', this.allWhere(market, query));
  }

  /** The files of `where` by the seller id, a UUID v7: newest first, on the primary key. */
  private newestFirst(
    market: MarketContext,
    query: ListPageQuery,
    tab: 'all' | 'changes-needed',
    where: Prisma.SellersSellerFileWhereInput,
  ): Promise<readonly ListedSeller[]> {
    const cursor = query.order === undefined && query.after?.tab === tab ? query.after : null;
    const order = query.order;
    return this.files(
      market,
      cursor === null
        ? where
        : { ...where, AND: [...asArray(where.AND), { sellerId: { lt: cursor.sellerId } }] },
      order === undefined
        ? [{ sellerId: 'desc' }]
        : order.key === 'name'
          ? byName(order.direction)
          : [{ sellerId: order.direction }],
      query.take,
      order === undefined ? 0 : (query.offset ?? 0),
    );
  }

  async countMatching(market: MarketContext, tab: FileTab, query: ListPageQuery): Promise<number> {
    const tx = this.prisma.tx(market);
    if (tab === 'awaiting-review') {
      return tx.sellersBusinessFileRevision.count({ where: this.awaitingWhere(market, query) });
    }
    return tx.sellersSellerFile.count({
      where:
        tab === 'incomplete'
          ? this.incompleteWhere(market, query)
          : tab === 'changes-needed'
            ? this.changesWhere(market, query)
            : this.allWhere(market, query),
    });
  }

  /** "Awaiting review" under the query's filters, without the cursor (A3). */
  private awaitingWhere(
    market: MarketContext,
    query: ListPageQuery,
  ): Prisma.SellersBusinessFileRevisionWhereInput {
    return {
      marketId: market.marketId,
      status: 'pending',
      ...(query.kind === null ? {} : { kind: query.kind }),
      ...(query.areaCode === null && query.activityId == null
        ? {}
        : {
            sellerFile: {
              ...(query.areaCode === null ? {} : { serviceAreaCode: query.areaCode }),
              ...activityWhere(query.activityId),
            },
          }),
      ...(query.onlyIds === null ? {} : { sellerId: { in: [...query.onlyIds] } }),
    };
  }

  /** "Incomplete" under the query's filters, without the cursor (A4). */
  private incompleteWhere(
    market: MarketContext,
    query: ListPageQuery,
  ): Prisma.SellersSellerFileWhereInput {
    const and: Prisma.SellersSellerFileWhereInput[] = [];
    if (query.outsideArea) {
      and.push({
        addressCiphertext: { not: null },
        OR: [{ serviceAreaCode: null }, { serviceAreaCode: { notIn: [...query.openAreaCodes] } }],
      });
    }
    return {
      marketId: market.marketId,
      approvedRevisionId: null,
      changesRevisionId: null,
      draftComplete: false,
      revisions: { none: { marketId: market.marketId, status: 'pending' } },
      ...(query.onlyIds === null ? {} : { sellerId: { in: [...query.onlyIds] } }),
      ...(query.areaCode === null ? {} : { serviceAreaCode: query.areaCode }),
      ...activityWhere(query.activityId),
      ...(and.length === 0 ? {} : { AND: and }),
    };
  }

  /** "Changes needed" under the query's filters, without the cursor: a few files, partial index. */
  private changesWhere(
    market: MarketContext,
    query: ListPageQuery,
  ): Prisma.SellersSellerFileWhereInput {
    return {
      ...this.allWhere(market, query),
      changesRevisionId: { not: null },
      revisions: { none: { marketId: market.marketId, status: 'pending' } },
    };
  }

  /** "All" under the query's filters, without the cursor (A5). */
  private allWhere(
    market: MarketContext,
    query: ListPageQuery,
  ): Prisma.SellersSellerFileWhereInput {
    return {
      marketId: market.marketId,
      ...(query.areaCode === null ? {} : { serviceAreaCode: query.areaCode }),
      ...activityWhere(query.activityId),
      ...(query.onlyIds === null ? {} : { sellerId: { in: [...query.onlyIds] } }),
    };
  }

  async counts(market: MarketContext): Promise<ListCounts> {
    const tx = this.prisma.tx(market);
    const [pending, changesNeeded, incomplete, all] = await Promise.all([
      tx.sellersBusinessFileRevision.groupBy({
        by: ['kind'],
        where: { marketId: market.marketId, status: 'pending' },
        _count: { _all: true },
      }),
      tx.sellersSellerFile.count({
        where: {
          marketId: market.marketId,
          changesRevisionId: { not: null },
          revisions: { none: { marketId: market.marketId, status: 'pending' } },
        },
      }),
      tx.sellersSellerFile.count({
        where: {
          marketId: market.marketId,
          approvedRevisionId: null,
          changesRevisionId: null,
          draftComplete: false,
          revisions: { none: { marketId: market.marketId, status: 'pending' } },
        },
      }),
      tx.sellersSellerFile.count({ where: { marketId: market.marketId } }),
    ]);
    const of = (kind: ListKind): number =>
      pending.find((group) => group.kind === kind)?._count._all ?? 0;
    return {
      awaitingReview: { onboarding: of('onboarding'), identityChange: of('identity-change') },
      changesNeeded,
      incomplete,
      all,
    };
  }

  async searchCandidates(
    market: MarketContext,
    search: ListSearch,
    cap: number,
  ): Promise<SearchCandidates> {
    const tx = this.prisma.tx(market);
    const [byName, bySlug] = await Promise.all([
      tx.sellersSellerFile.findMany({
        where: {
          marketId: market.marketId,
          storeNameKey: { gte: search.nameKey, lt: search.nameKey + PREFIX_END },
        },
        orderBy: { storeNameKey: 'asc' },
        take: cap + 1,
        select: { sellerId: true },
      }),
      search.slug === null
        ? Promise.resolve([] as { sellerId: string }[])
        : tx.sellersShopSlug.findMany({
            where: {
              marketId: market.marketId,
              state: 'held',
              slug: { gte: search.slug, lt: search.slug + PREFIX_END },
            },
            orderBy: { slug: 'asc' },
            take: cap + 1,
            select: { sellerId: true },
          }),
    ]);
    const merged = new Set([...byName, ...bySlug].map((row) => row.sellerId as Id<'Seller'>));
    // A slug holder with no file in this Market (a purged file) is dropped by the page query,
    // which reads `seller_files` with the Market; the cap counts what the two indexes named.
    return {
      ids: [...merged].slice(0, cap),
      overflow: byName.length > cap || bySlug.length > cap || merged.size > cap,
    };
  }

  private async files(
    market: MarketContext,
    where: Prisma.SellersSellerFileWhereInput,
    orderBy: Prisma.SellersSellerFileOrderByWithRelationInput[],
    take: number,
    skip: number,
  ): Promise<readonly ListedSeller[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.sellersSellerFile.findMany({
      where,
      orderBy,
      ...(skip === 0 ? {} : { skip }),
      take,
      select: FILE_SELECT,
    });
    const sellerIds = rows.map((row) => row.sellerId);
    const [slugs, addresses, pending] = await Promise.all([
      this.heldSlugs(market, sellerIds),
      this.addressPresence(market, sellerIds),
      this.pendingOf(market, sellerIds),
    ]);
    return rows.map((row) =>
      listed(row, {
        heldSlug: slugs.get(row.sellerId) ?? null,
        hasAddress: addresses.has(row.sellerId),
        pending: pending.get(row.sellerId) ?? null,
      }),
    );
  }

  private async heldSlugs(
    market: MarketContext,
    sellerIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).sellersShopSlug.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, state: 'held' },
      select: { sellerId: true, slug: true },
    });
    return new Map(rows.map((row) => [row.sellerId, row.slug]));
  }

  /** The sellers of the ids that have an address saved: a presence test, never the value. */
  private async addressPresence(
    market: MarketContext,
    sellerIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (sellerIds.length === 0) return new Set();
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        addressCiphertext: { not: null },
      },
      select: { sellerId: true },
    });
    return new Set(rows.map((row) => row.sellerId));
  }

  private async pendingOf(
    market: MarketContext,
    sellerIds: readonly string[],
  ): Promise<ReadonlyMap<string, PendingRow>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).sellersBusinessFileRevision.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, status: 'pending' },
      select: {
        id: true,
        sellerId: true,
        kind: true,
        revisionNo: true,
        createdAt: true,
        reviewDueAt: true,
      },
    });
    return new Map(rows.map((row) => [row.sellerId, row]));
  }
}

function listed(
  file: FileRow,
  extra: {
    readonly heldSlug: string | null;
    readonly hasAddress: boolean;
    readonly pending: PendingRow | null;
  },
): ListedSeller {
  return {
    sellerId: file.sellerId as Id<'Seller'>,
    origin: originOf(file.origin),
    storeName: file.storeName,
    heldSlug: extra.heldSlug,
    draftSlug: file.draftSlug,
    serviceAreaCode: file.serviceAreaCode,
    operatingTimezone: file.operatingTimezone,
    draftComplete: file.draftComplete,
    hasApprovedRevision: file.approvedRevisionId !== null,
    changesRequested: file.changesRevisionId !== null,
    hasAddress: extra.hasAddress,
    createdAt: toInstant(file.createdAt),
    lastChangedAt: toInstant(file.lastChangedAt),
    mainActivityId:
      (file.businessActivities.find((held) => held.isMain)?.activityId as
        Id<'BusinessActivity'> | undefined) ?? null,
    activityCount: file.businessActivities.length,
    pending:
      extra.pending === null
        ? null
        : {
            revisionId: extra.pending.id as Id<'BusinessFileRevision'>,
            kind: kindOf(extra.pending.kind),
            revisionNo: extra.pending.revisionNo,
            submittedAt: toInstant(extra.pending.createdAt),
            reviewDueAt:
              extra.pending.reviewDueAt === null ? null : toInstant(extra.pending.reviewDueAt),
          },
  };
}
