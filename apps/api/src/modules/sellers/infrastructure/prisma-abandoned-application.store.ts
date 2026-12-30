import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AbandonedApplication,
  AbandonedApplicationStore,
  PurgedApplication,
  PurgeMoment,
  PurgeReason,
} from '../application/ports/abandoned-applications';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const MAX_PAGE = 100;

/** The newest row of a list by one time, or nothing. */
const newest = <K extends string>(column: K) => ({
  select: { [column]: true } as Record<K, true>,
  orderBy: { [column]: 'desc' } as Record<K, 'desc'>,
  take: 1,
});

/** Every time a seller's own work leaves in a row that does not also change the file. */
const WORK_COLUMNS = {
  sellerId: true,
  version: true,
  lastChangedAt: true,
  storeHours: { select: { updatedAt: true, statusPeriods: newest('createdAt') } },
  orderAlerts: { select: { updatedAt: true } },
  activityRequest: { select: { requestedAt: true } },
  activityChangeRequests: newest('requestedAt'),
  // Not `updatedAt`: that also moves when an admin or the system decides.
  cultures: newest('requestedAt'),
  storeProfile: {
    select: {
      minimumOrderChangedAt: true,
      handledAllergensChangedAt: true,
      revisions: newest('createdAt'),
      images: newest('createdAt'),
    },
  },
} as const;

/** Never approved, nobody deciding, and nothing recorded that no role may delete. */
const purgeable = (market: MarketContext, { now, evidenceHeld }: PurgeMoment) => ({
  marketId: market.marketId,
  approvedRevisionId: null,
  decisionIntent: null,
  revisions: { none: { status: { in: ['pending', 'approved', 'superseded'] } } },
  // An admin confirmed a tax answer or changed a review flag: kept (data design 10.2).
  offerReviewFlagChanges: { none: {} },
  taxProfile: {
    changes: { none: {} },
    periods: { none: { OR: [{ validFrom: { lte: toDate(now) } }, { replacedAt: { not: null } }] } },
    ...(evidenceHeld ? { evidence: { none: {} } } : {}),
  },
});

/**
 * {@link AbandonedApplicationStore} on every table of `sellers` that holds a row of a seller (data
 * design 10.2). Each statement names the Market and the seller. The database refuses the deletes too
 * unless the mark exists, and refuses the mark for a seller that is approved, waiting or being decided.
 */
export class PrismaAbandonedApplicationStore implements AbandonedApplicationStore {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    at: PurgeMoment,
    after: Pick<AbandonedApplication, 'sellerId' | 'lastChangedAt'> | null,
    limit: number,
  ): Promise<readonly AbandonedApplication[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) {
      throw new RangeError('page: 1 to 100 rows');
    }
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        ...purgeable(market, at),
        lastChangedAt: { lt: toDate(at.before) },
        ...(after === null
          ? {}
          : {
              OR: [
                { lastChangedAt: { gt: toDate(after.lastChangedAt) } },
                { lastChangedAt: toDate(after.lastChangedAt), sellerId: { gt: after.sellerId } },
              ],
            }),
      },
      orderBy: [{ lastChangedAt: 'asc' }, { sellerId: 'asc' }],
      take: limit,
      select: WORK_COLUMNS,
    });
    return rows.map(toApplication);
  }

  async purge(
    market: MarketContext,
    application: AbandonedApplication,
    reason: PurgeReason,
    at: PurgeMoment,
  ): Promise<PurgedApplication | null> {
    const tx = this.prisma.tx(market);
    const { before, now } = at;
    const { sellerId } = application;
    const version = application.version + 1;
    const own = { marketId: market.marketId, sellerId };
    const cutoff = toDate(before);

    // First the claim: it takes the row's lock, and a submission, a save or a decision that was
    // faster leaves nothing to claim. The pointer goes before the revisions it names (RESTRICT).
    const { count: claimed } = await tx.sellersSellerFile.updateMany({
      where: {
        ...own,
        version: application.version,
        approvedRevisionId: null,
        decisionIntent: null,
        lastChangedAt: { lt: cutoff },
      },
      data: { version, changesRevisionId: null },
    });
    if (claimed !== 1) return null;
    // A save of the hours locks this row before their periods, so the purge does too, or both wait.
    await tx.sellersStoreHours.updateMany({ where: own, data: { version: { increment: 1 } } });
    const held = await tx.sellersSellerFile.findFirst({
      where: { ...purgeable(market, at), sellerId },
      select: WORK_COLUMNS,
    });
    if (held === null || held.version !== version) return null;
    if (Temporal.Instant.compare(toApplication(held).lastWorkAt, before) >= 0) return null;

    const [images, evidence] = [
      // Through the picture, whose index leads with the seller; the renditions have none.
      await tx.sellersStoreImage.findMany({
        where: own,
        select: { renditions: { select: { objectKey: true } } },
      }),
      await tx.sellersTaxEvidenceFile.findMany({
        where: own,
        select: { id: true, objectKey: true },
      }),
    ];
    await tx.sellersPurgedApplication.create({
      data: { ...own, tenantId: market.tenantId, reason, purgedAt: toDate(now) },
      select: { sellerId: true },
    });

    // The checks and the changes request of a revision, and the renditions of a picture, go by their
    // cascading foreign keys. A row of the seller's own work is deleted only when it is older than the
    // cut-off: one written meanwhile stays, holds the file by its foreign key and ends the unit.
    await tx.sellersIdentifierClaim.deleteMany({ where: own });
    await tx.sellersBusinessFileRevision.deleteMany({ where: own });
    await tx.sellersRegisterCheck.deleteMany({ where: own });
    await tx.sellersRegisterCheckLog.deleteMany({ where: own });
    await tx.sellersTaxRegistrationDraft.deleteMany({ where: own });
    await tx.sellersTaxRegistrationStanding.deleteMany({ where: own });
    // Only the files read above (none on hold): one that came meanwhile holds the profile by its foreign key
    // and ends the unit, so no stored file loses its row.
    await tx.sellersTaxEvidenceFile.deleteMany({
      where: { ...own, id: { in: evidence.map((row) => row.id) } },
    });
    await tx.sellersTaxRegistrationPeriod.deleteMany({ where: own });
    await tx.sellersSellerTaxProfile.deleteMany({ where: own });
    await tx.sellersAdminFlag.deleteMany({ where: own });
    await tx.sellersSellerBusinessActivity.deleteMany({ where: own });
    await tx.sellersSellerBusinessActivityChange.deleteMany({ where: own });
    await tx.sellersSellerActivityRequest.deleteMany({
      where: { ...own, requestedAt: { lt: cutoff } },
    });
    await tx.sellersSellerActivityChangeRequest.deleteMany({
      where: { ...own, requestedAt: { lt: cutoff } },
    });
    await tx.sellersSellerCulture.deleteMany({ where: { ...own, requestedAt: { lt: cutoff } } });
    await tx.sellersSellerOrderAlerts.deleteMany({ where: { ...own, updatedAt: { lt: cutoff } } });
    await tx.sellersStoreSpecialDayPeriod.deleteMany({ where: own });
    await tx.sellersStoreSpecialDay.deleteMany({ where: own });
    await tx.sellersStoreHoursPeriod.deleteMany({ where: own });
    await tx.sellersStoreStatusPeriod.deleteMany({ where: { ...own, createdAt: { lt: cutoff } } });
    await tx.sellersStoreHours.deleteMany({ where: { ...own, updatedAt: { lt: cutoff } } });
    await tx.sellersSellerHealthDay.deleteMany({ where: own });
    await tx.sellersSellerHealthSnapshot.deleteMany({ where: own });
    await tx.sellersSellerHealthRequest.deleteMany({ where: own });
    await tx.sellersBuyingGateState.deleteMany({ where: own });
    await tx.sellersApplicationReminders.deleteMany({ where: own });
    await tx.sellersStoreImage.deleteMany({ where: { ...own, createdAt: { lt: cutoff } } });
    await tx.sellersStoreProfile.updateMany({ where: own, data: { publishedRevisionId: null } });
    await tx.sellersStoreProfileRevision.deleteMany({
      where: { ...own, createdAt: { lt: cutoff } },
    });
    await tx.sellersStoreProfile.deleteMany({ where: own });
    await tx.sellersSellerAdminSettings.deleteMany({ where: own });
    // The store address is free again. A retired one is never held again (Q-M3) and stays.
    await tx.sellersShopSlug.deleteMany({ where: { ...own, state: 'held', everPublic: false } });
    const { count: deleted } = await tx.sellersSellerFile.deleteMany({
      where: { ...own, version },
    });
    if (deleted !== 1) throw new Error('purge: the claimed file was not there to delete');

    return {
      version,
      imageKeys: images.flatMap((row) => row.renditions.map(({ objectKey }) => objectKey)),
      evidenceKeys: evidence.map((row) => row.objectKey),
    };
  }

  async isPurged(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean> {
    const count = await this.prisma.tx(market).sellersPurgedApplication.count({
      where: { marketId: market.marketId, sellerId },
    });
    return count > 0;
  }

  async markAccessErased(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).sellersPurgedApplication.updateMany({
      where: { marketId: market.marketId, sellerId, accessErasedAt: null },
      data: { accessErasedAt: toDate(at) },
    });
  }

  async countAccessNotErased(market: MarketContext, before: Temporal.Instant): Promise<number> {
    return this.prisma.tx(market).sellersPurgedApplication.count({
      where: {
        marketId: market.marketId,
        accessErasedAt: null,
        purgedAt: { lt: toDate(before) },
      },
    });
  }
}

interface WorkRow {
  readonly sellerId: string;
  readonly version: number;
  readonly lastChangedAt: Date;
  readonly storeHours: {
    readonly updatedAt: Date;
    readonly statusPeriods: readonly { readonly createdAt: Date }[];
  } | null;
  readonly orderAlerts: { readonly updatedAt: Date } | null;
  readonly activityRequest: { readonly requestedAt: Date } | null;
  readonly activityChangeRequests: readonly { readonly requestedAt: Date }[];
  readonly cultures: readonly { readonly requestedAt: Date }[];
  readonly storeProfile: {
    readonly minimumOrderChangedAt: Date | null;
    readonly handledAllergensChangedAt: Date | null;
    readonly revisions: readonly { readonly createdAt: Date }[];
    readonly images: readonly { readonly createdAt: Date }[];
  } | null;
}

function toApplication(row: WorkRow): AbandonedApplication {
  const times = [
    row.lastChangedAt,
    row.storeHours?.updatedAt,
    row.storeHours?.statusPeriods[0]?.createdAt,
    row.orderAlerts?.updatedAt,
    row.activityRequest?.requestedAt,
    row.activityChangeRequests[0]?.requestedAt,
    row.cultures[0]?.requestedAt,
    row.storeProfile?.minimumOrderChangedAt,
    row.storeProfile?.handledAllergensChangedAt,
    row.storeProfile?.revisions[0]?.createdAt,
    row.storeProfile?.images[0]?.createdAt,
  ].flatMap((at) => (at === null || at === undefined ? [] : [at.getTime()]));
  return {
    sellerId: row.sellerId as Id<'Seller'>,
    version: row.version,
    lastChangedAt: toInstant(row.lastChangedAt),
    lastWorkAt: Temporal.Instant.fromEpochMilliseconds(Math.max(...times)),
  };
}
