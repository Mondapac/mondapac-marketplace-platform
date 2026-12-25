import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CampaignCriteria,
  CampaignLink,
  CampaignRepository,
  CampaignRow,
  CampaignWindow,
  PlannedHolder,
  PlannedTime,
  WatchedCampaign,
} from '../application/ports/campaign.repository';
import type { BudgetLevel } from '../domain/budget';
import type {
  CampaignGoal,
  CampaignKind,
  CampaignRecord,
  CampaignState,
  CampaignStatus,
} from '../domain/campaign';
import { contentKey, type ContentKind, type ContentRef } from '../domain/content';
import { removedUnused } from './prisma-campaign-link.repository';
import { fromDate, toDate } from './instants';

type Row = Prisma.MarketingCampaignGetPayload<object>;
type Where = Prisma.MarketingCampaignWhereInput;

const toRecord = (row: Row): CampaignRecord => ({
  id: row.id as Id<'Campaign'>,
  name: row.name,
  goal: row.goal as CampaignGoal,
  kind: row.kind as CampaignKind,
  occasion:
    row.occasionKey === null || row.occasionYear === null
      ? null
      : { key: row.occasionKey, year: row.occasionYear },
  startsAt: fromDate(row.startsAt),
  endsAt: fromDate(row.endsAt),
  budgetMinor: row.budgetMinor,
  currency: row.currency,
  zones: row.zones,
  status: row.status as CampaignStatus,
  spend: {
    minor: row.spentMinor,
    level: row.budgetLevel as BudgetLevel,
    checkedAt: row.spentCheckedAt === null ? null : fromDate(row.spentCheckedAt),
  },
  version: row.version,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

type LinkRow = Prisma.MarketingCampaignPromotionGetPayload<object>;
const toLink = (row: LinkRow): CampaignLink => ({
  promotionId: row.promotionId as Id<'Promotion'>,
  fromMinor: row.spentFromMinor,
  spentMinor: row.spentMinor,
});

type ContentRow = Prisma.MarketingCampaignContentGetPayload<object>;
type ContentId = ContentRef['id'];
/** A slide is stored by its own id, with its slider beside it. */
const toContent = (row: ContentRow): ContentRef =>
  row.sliderId === null
    ? { kind: row.kind as ContentKind, id: row.contentId as ContentId, slideId: null }
    : {
        kind: row.kind as ContentKind,
        id: row.sliderId as ContentId,
        slideId: row.contentId as ContentId,
      };
const contentColumns = ({ kind, id, slideId }: ContentRef) => ({
  kind,
  contentId: slideId ?? id,
  sliderId: slideId === null ? null : id,
});

/** The columns a change may write; the spend is the budget check's. */
const editable = (campaign: CampaignRecord) => ({
  name: campaign.name,
  goal: campaign.goal,
  kind: campaign.kind,
  occasionKey: campaign.occasion?.key ?? null,
  occasionYear: campaign.occasion?.year ?? null,
  startsAt: toDate(campaign.startsAt),
  endsAt: toDate(campaign.endsAt),
  budgetMinor: campaign.budgetMinor,
  zones: [...campaign.zones],
  status: campaign.status,
  version: campaign.version,
  updatedAt: toDate(campaign.updatedAt),
});

/** The rows in a state at `now`: the same rule as `campaignStateOf`. */
function stateWhere(state: CampaignState, now: Date): Where {
  switch (state) {
    case 'DRAFT':
      return { status: 'DRAFT' };
    case 'SCHEDULED':
      return { status: 'PLANNED', startsAt: { gt: now }, endsAt: { gt: now } };
    case 'RUNNING':
      return { status: 'PLANNED', startsAt: { lte: now }, endsAt: { gt: now } };
    case 'ENDED':
      return { status: 'PLANNED', endsAt: { lte: now } };
  }
}

/** Everything a search asks for but the state. */
function criteriaWhere(market: MarketContext, criteria: CampaignCriteria): Where {
  return {
    marketId: market.marketId,
    ...(criteria.text === null
      ? {}
      : { name: { contains: criteria.text, mode: 'insensitive' as const } }),
    ...(criteria.goals.length === 0 ? {} : { goal: { in: [...criteria.goals] } }),
    ...(criteria.kinds.length === 0 ? {} : { kind: { in: [...criteria.kinds] } }),
    ...(criteria.occasionKey === null ? {} : { occasionKey: criteria.occasionKey }),
    ...(criteria.onlyIds === null ? {} : { id: { in: [...criteria.onlyIds] } }),
  };
}

function orderOf(window: CampaignWindow): Prisma.MarketingCampaignOrderByWithRelationInput[] {
  const direction = window.descending ? 'desc' : 'asc';
  const primary: Readonly<
    Record<CampaignWindow['sort'], Prisma.MarketingCampaignOrderByWithRelationInput>
  > = {
    starts: { startsAt: direction },
    ends: { endsAt: direction },
    name: { name: direction },
    created: { createdAt: direction },
    // "No total limit" is more than any amount.
    budget: { budgetMinor: { sort: direction, nulls: window.descending ? 'first' : 'last' } },
  };
  // The id breaks ties, so a page boundary never repeats or skips a row.
  return [primary[window.sort], { id: direction }];
}

/** {@link CampaignRepository} on `marketing.campaigns` and the tables of its links. */
export class PrismaCampaignRepository implements CampaignRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, campaign: CampaignRecord): Promise<void> {
    await this.prisma.tx(market).marketingCampaign.create({
      data: {
        ...editable(campaign),
        id: campaign.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency: campaign.currency,
        createdByAccountId: campaign.createdByAccountId,
        createdAt: toDate(campaign.createdAt),
      },
    });
  }

  async find(market: MarketContext, id: Id<'Campaign'>): Promise<CampaignRecord | null> {
    const row = await this.prisma
      .tx(market)
      .marketingCampaign.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toRecord(row);
  }

  async update(market: MarketContext, campaign: CampaignRecord): Promise<boolean> {
    const { count } = await this.prisma.tx(market).marketingCampaign.updateMany({
      where: { marketId: market.marketId, id: campaign.id, version: campaign.version - 1 },
      data: editable(campaign),
    });
    return count === 1;
  }

  async hasOrders(market: MarketContext, id: Id<'Campaign'>): Promise<boolean> {
    const { marketId } = market;
    const row = await this.prisma.tx(market).marketingOrderSource.findFirst({
      where: { marketId, OR: [{ link: { campaignId: id } }, { partner: { campaignId: id } }] },
      select: { orderId: true },
    });
    return row !== null;
  }

  async hasEmails(market: MarketContext, id: Id<'Campaign'>): Promise<boolean> {
    const row = await this.prisma.tx(market).marketingCampaignEmail.findFirst({
      where: { marketId: market.marketId, campaignId: id },
      select: { id: true },
    });
    return row !== null;
  }

  async deleteDraft(market: MarketContext, id: Id<'Campaign'>, version: number) {
    return removedUnused(() =>
      this.prisma.tx(market).marketingCampaign.deleteMany({
        where: { marketId: market.marketId, id, version, status: 'DRAFT' },
      }),
    );
  }

  async search(
    market: MarketContext,
    criteria: CampaignCriteria,
    window: CampaignWindow,
    now: Temporal.Instant,
  ): Promise<{ readonly rows: readonly CampaignRow[]; readonly total: number }> {
    const tx = this.prisma.tx(market);
    const where: Where = {
      ...criteriaWhere(market, criteria),
      ...(criteria.state === null ? {} : stateWhere(criteria.state, toDate(now))),
    };
    const total = await tx.marketingCampaign.count({ where });
    const rows = await tx.marketingCampaign.findMany({
      where,
      include: { _count: { select: { promotions: true } } },
      orderBy: orderOf(window),
      skip: window.offset,
      take: window.limit,
    });
    return {
      rows: rows.map((row) => ({
        campaign: toRecord(row),
        promotionCount: row._count.promotions,
      })),
      total,
    };
  }

  async countByState(
    market: MarketContext,
    criteria: CampaignCriteria,
    now: Temporal.Instant,
  ): Promise<Readonly<Record<CampaignState | 'ALL', number>>> {
    const tx = this.prisma.tx(market);
    const base = criteriaWhere(market, criteria);
    const count = (state: CampaignState) =>
      tx.marketingCampaign.count({ where: { ...base, ...stateWhere(state, toDate(now)) } });
    const DRAFT = await count('DRAFT');
    const SCHEDULED = await count('SCHEDULED');
    const RUNNING = await count('RUNNING');
    const ENDED = await count('ENDED');
    // Every campaign is in exactly one state.
    return { ALL: DRAFT + SCHEDULED + RUNNING + ENDED, DRAFT, SCHEDULED, RUNNING, ENDED };
  }

  async overlapping(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    limit: number,
  ): Promise<readonly CampaignRecord[]> {
    const rows = await this.prisma.tx(market).marketingCampaign.findMany({
      where: {
        marketId: market.marketId,
        startsAt: { lt: toDate(window.to) },
        endsAt: { gt: toDate(window.from) },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async linksOf(market: MarketContext, id: Id<'Campaign'>): Promise<readonly CampaignLink[]> {
    const rows = await this.prisma.tx(market).marketingCampaignPromotion.findMany({
      where: { marketId: market.marketId, campaignId: id },
      orderBy: [{ addedAt: 'asc' }, { promotionId: 'asc' }],
    });
    return rows.map(toLink);
  }

  async changePromotions(
    market: MarketContext,
    id: Id<'Campaign'>,
    change: Parameters<CampaignRepository['changePromotions']>[2],
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const links = tx.marketingCampaignPromotion;
    if (change.removed.length > 0) {
      const where = {
        marketId: market.marketId,
        campaignId: id,
        promotionId: { in: [...change.removed] },
      };
      const { _sum } = await links.aggregate({ where, _sum: { spentMinor: true } });
      await links.deleteMany({ where });
      // The caller's unit already holds the campaign's row, so no budget check writes between.
      if (_sum.spentMinor !== null && _sum.spentMinor > 0n) {
        await tx.marketingCampaign.updateMany({
          where: { marketId: market.marketId, id },
          data: { spentUnlinkedMinor: { increment: _sum.spentMinor } },
        });
      }
    }
    if (change.added.length === 0) return true;
    // ON CONFLICT DO NOTHING: a promotion of another campaign is counted, not an aborted unit.
    const { count } = await links.createMany({
      data: change.added.map((promotionId) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        promotionId,
        campaignId: id,
        addedAt: toDate(change.at),
        addedByAccountId: change.by,
      })),
      skipDuplicates: true,
    });
    return count === change.added.length;
  }

  async contentOf(market: MarketContext, id: Id<'Campaign'>): Promise<readonly ContentRef[]> {
    const rows = await this.prisma.tx(market).marketingCampaignContent.findMany({
      where: { marketId: market.marketId, campaignId: id },
      orderBy: [{ addedAt: 'asc' }, { kind: 'asc' }, { contentId: 'asc' }],
    });
    return rows.map(toContent);
  }

  async plannedTimesOf(
    market: MarketContext,
    refs: readonly ContentRef[],
  ): Promise<ReadonlyMap<string, readonly PlannedTime[]>> {
    const rows = await this.prisma.tx(market).marketingCampaignContent.findMany({
      where: {
        marketId: market.marketId,
        contentId: { in: refs.map((ref) => contentColumns(ref).contentId) },
        campaign: { status: 'PLANNED' },
      },
      include: { campaign: { select: { startsAt: true, endsAt: true } } },
    });
    const times = new Map<string, PlannedTime[]>();
    for (const row of rows) {
      const key = contentKey(toContent(row));
      const time = { start: fromDate(row.campaign.startsAt), end: fromDate(row.campaign.endsAt) };
      times.set(key, [...(times.get(key) ?? []), time]);
    }
    return times;
  }

  async plannedHoldersOf(
    market: MarketContext,
    kind: ContentKind,
    ids: readonly ContentRef['id'][],
  ): Promise<ReadonlyMap<string, readonly PlannedHolder[]>> {
    const rows = await this.prisma.tx(market).marketingCampaignContent.findMany({
      where: {
        marketId: market.marketId,
        kind,
        contentId: { in: [...ids] },
        campaign: { status: 'PLANNED' },
      },
      select: {
        contentId: true,
        campaign: { select: { id: true, name: true, startsAt: true, endsAt: true } },
      },
      orderBy: [{ campaign: { startsAt: 'asc' } }, { campaignId: 'asc' }],
    });
    const holders = new Map<string, PlannedHolder[]>();
    for (const { contentId, campaign } of rows) {
      const holder = {
        id: campaign.id as Id<'Campaign'>,
        name: campaign.name,
        startsAt: fromDate(campaign.startsAt),
        endsAt: fromDate(campaign.endsAt),
      };
      holders.set(contentId, [...(holders.get(contentId) ?? []), holder]);
    }
    return holders;
  }

  async changeContent(
    market: MarketContext,
    id: Id<'Campaign'>,
    change: Parameters<CampaignRepository['changeContent']>[2],
  ): Promise<void> {
    const content = this.prisma.tx(market).marketingCampaignContent;
    if (change.removed.length > 0) {
      await content.deleteMany({
        where: {
          marketId: market.marketId,
          campaignId: id,
          OR: change.removed.map((ref) => {
            const { kind, contentId } = contentColumns(ref);
            return { kind, contentId };
          }),
        },
      });
    }
    if (change.added.length > 0) {
      await content.createMany({
        data: change.added.map((ref) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          campaignId: id,
          ...contentColumns(ref),
          addedAt: toDate(change.at),
          addedByAccountId: change.by,
        })),
      });
    }
  }

  async watched(
    market: MarketContext,
    window: Parameters<CampaignRepository['watched']>[1],
    limit: number,
  ): Promise<readonly WatchedCampaign[]> {
    const rows = await this.prisma.tx(market).marketingCampaign.findMany({
      where: {
        marketId: market.marketId,
        status: 'PLANNED',
        startsAt: { lte: toDate(window.startedBy) },
        endsAt: { gt: toDate(window.endsAfter) },
        ...(window.after === null ? {} : { id: { gt: window.after } }),
      },
      include: { promotions: { orderBy: { promotionId: 'asc' } } },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      campaign: toRecord(row),
      unlinkedMinor: row.spentUnlinkedMinor,
      links: row.promotions.map(toLink),
    }));
  }

  async recordSpend(
    market: MarketContext,
    id: Id<'Campaign'>,
    version: number,
    reading: Parameters<CampaignRepository['recordSpend']>[3],
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const { count } = await tx.marketingCampaign.updateMany({
      where: { marketId: market.marketId, id, version },
      data: {
        spentMinor: reading.spentMinor,
        budgetLevel: reading.level,
        spentCheckedAt: toDate(reading.at),
      },
    });
    if (count !== 1) return false;
    for (const link of reading.links) {
      await tx.marketingCampaignPromotion.updateMany({
        where: { marketId: market.marketId, campaignId: id, promotionId: link.promotionId },
        data: { spentFromMinor: link.fromMinor, spentMinor: link.spentMinor },
      });
    }
    return true;
  }
}
