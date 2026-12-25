import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CampaignLinkRepository,
  CountedLink,
  LinkWithCampaign,
  Removal,
} from '../application/ports/campaign-link.repository';
import type {
  CampaignSourcedOrder,
  LinkForReport,
  OrderSourcesWindow,
  PeriodSourcedOrder,
} from '../contracts/marketing-report.facade';
import type { CampaignStatus } from '../domain/campaign';
import {
  sourceOf,
  type CampaignLinkRecord,
  type CampaignPartnerRecord,
  type OrderSourceRecord,
} from '../domain/campaign-link';
import { dayToDate, fromDate, toDate } from './instants';

const toLink = (row: Prisma.MarketingCampaignLinkGetPayload<object>): CampaignLinkRecord => ({
  id: row.id as Id<'CampaignLink'>,
  campaignId: row.campaignId as Id<'Campaign'>,
  slug: row.slug,
  label: row.label,
  path: row.path,
  active: row.active,
  version: row.version,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

const toPartner = (
  row: Prisma.MarketingCampaignPartnerGetPayload<object>,
): CampaignPartnerRecord => ({
  id: row.id as Id<'CampaignPartner'>,
  campaignId: row.campaignId as Id<'Campaign'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  name: row.name,
  version: row.version,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

interface CodedOrder {
  readonly partnerId: string | null;
  readonly recordedAt: Date;
}

/** {@link CampaignLinkRepository} on marketing's link, partner and order source tables. */
export class PrismaCampaignLinkRepository implements CampaignLinkRepository {
  constructor(private readonly prisma: PrismaService) {}

  async linksOf(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
  ): Promise<readonly CountedLink[]> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const rows = await tx.marketingCampaignLink.findMany({
      where: { marketId, campaignId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (rows.length === 0) return [];
    const sums = await tx.marketingCampaignLinkDay.groupBy({
      by: ['linkId'],
      where: { marketId, linkId: { in: rows.map((row) => row.id) } },
      _sum: { opens: true },
    });
    const opens = new Map(sums.map((sum) => [sum.linkId, sum._sum.opens ?? 0]));
    return rows.map((row) => ({ link: toLink(row), opens: opens.get(row.id) ?? 0 }));
  }

  async findLink(
    market: MarketContext,
    id: Id<'CampaignLink'>,
  ): Promise<CampaignLinkRecord | null> {
    const row = await this.prisma
      .tx(market)
      .marketingCampaignLink.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toLink(row);
  }

  async findBySlug(market: MarketContext, slug: string): Promise<LinkWithCampaign | null> {
    const row = await this.prisma.tx(market).marketingCampaignLink.findFirst({
      where: { marketId: market.marketId, slug },
      include: { campaign: { select: { status: true, startsAt: true, endsAt: true } } },
    });
    if (row === null) return null;
    return {
      link: toLink(row),
      campaign: {
        status: row.campaign.status as CampaignStatus,
        startsAt: fromDate(row.campaign.startsAt),
        endsAt: fromDate(row.campaign.endsAt),
      },
    };
  }

  async insertLink(market: MarketContext, link: CampaignLinkRecord): Promise<boolean> {
    // ON CONFLICT DO NOTHING: a taken address is an answer, not an aborted unit.
    const { count } = await this.prisma.tx(market).marketingCampaignLink.createMany({
      data: [
        {
          id: link.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          campaignId: link.campaignId,
          slug: link.slug,
          label: link.label,
          path: link.path,
          active: link.active,
          version: link.version,
          createdByAccountId: link.createdByAccountId,
          createdAt: toDate(link.createdAt),
          updatedAt: toDate(link.updatedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async updateLink(market: MarketContext, link: CampaignLinkRecord): Promise<boolean> {
    const { count } = await this.prisma.tx(market).marketingCampaignLink.updateMany({
      where: { marketId: market.marketId, id: link.id, version: link.version - 1 },
      data: {
        label: link.label,
        path: link.path,
        active: link.active,
        version: link.version,
        updatedAt: toDate(link.updatedAt),
      },
    });
    return count === 1;
  }

  async removeLink(
    market: MarketContext,
    id: Id<'CampaignLink'>,
    version: number,
  ): Promise<Removal> {
    const links = this.prisma.tx(market).marketingCampaignLink;
    const here = { marketId: market.marketId, id, version };
    const removed = await removedUnused(() =>
      links.deleteMany({ where: { ...here, days: { none: {} }, orders: { none: {} } } }),
    );
    if (removed !== 'none') return removed;
    return (await links.count({ where: here })) === 1 ? 'in-use' : 'changed';
  }

  async addOpen(
    market: MarketContext,
    id: Id<'CampaignLink'>,
    day: Temporal.PlainDate,
  ): Promise<void> {
    const { marketId, tenantId } = market;
    const key = { marketId, linkId: id, day: dayToDate(day) };
    // One INSERT ... ON CONFLICT DO UPDATE.
    await this.prisma.tx(market).marketingCampaignLinkDay.upsert({
      where: { marketId, marketId_linkId_day: key },
      create: { ...key, tenantId, opens: 1 },
      update: { opens: { increment: 1 } },
    });
  }

  async partnersOf(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
  ): Promise<readonly CampaignPartnerRecord[]> {
    const rows = await this.prisma.tx(market).marketingCampaignPartner.findMany({
      where: { marketId: market.marketId, campaignId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toPartner);
  }

  async findPartner(
    market: MarketContext,
    id: Id<'CampaignPartner'>,
  ): Promise<CampaignPartnerRecord | null> {
    const row = await this.prisma
      .tx(market)
      .marketingCampaignPartner.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toPartner(row);
  }

  async partnerOfAny(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<CampaignPartnerRecord | null> {
    if (promotionIds.length === 0) return null;
    const row = await this.prisma.tx(market).marketingCampaignPartner.findFirst({
      where: { marketId: market.marketId, promotionId: { in: [...promotionIds] } },
      orderBy: { id: 'asc' },
    });
    return row === null ? null : toPartner(row);
  }

  async insertPartner(market: MarketContext, partner: CampaignPartnerRecord): Promise<boolean> {
    const { count } = await this.prisma.tx(market).marketingCampaignPartner.createMany({
      data: [
        {
          id: partner.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          campaignId: partner.campaignId,
          promotionId: partner.promotionId,
          name: partner.name,
          version: partner.version,
          createdByAccountId: partner.createdByAccountId,
          createdAt: toDate(partner.createdAt),
          updatedAt: toDate(partner.updatedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async updatePartner(market: MarketContext, partner: CampaignPartnerRecord): Promise<boolean> {
    const { count } = await this.prisma.tx(market).marketingCampaignPartner.updateMany({
      where: { marketId: market.marketId, id: partner.id, version: partner.version - 1 },
      data: {
        name: partner.name,
        version: partner.version,
        updatedAt: toDate(partner.updatedAt),
      },
    });
    return count === 1;
  }

  async removePartner(
    market: MarketContext,
    id: Id<'CampaignPartner'>,
    version: number,
  ): Promise<Removal> {
    const partners = this.prisma.tx(market).marketingCampaignPartner;
    const here = { marketId: market.marketId, id, version };
    const removed = await removedUnused(() =>
      partners.deleteMany({ where: { ...here, orders: { none: {} } } }),
    );
    if (removed !== 'none') return removed;
    return (await partners.count({ where: here })) === 1 ? 'in-use' : 'changed';
  }

  async recordSource(market: MarketContext, source: OrderSourceRecord): Promise<void> {
    await this.prisma.tx(market).marketingOrderSource.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId: source.orderId,
          partnerId: source.partnerId,
          linkId: source.link?.id ?? null,
          linkOpenedAt: source.link === null ? null : toDate(source.link.openedAt),
          friendInvite: source.friendInvite,
          recordedAt: toDate(source.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
  }

  async sourcedOrders(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
    partnerWindow: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    limit: number,
  ): Promise<readonly CampaignSourcedOrder[]> {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const own = { where: { marketId, campaignId }, select: { id: true } };
    const linkIds = (await tx.marketingCampaignLink.findMany(own)).map(({ id }) => id);
    const partnerIds = (await tx.marketingCampaignPartner.findMany(own)).map(({ id }) => id);
    // By (market_id, partner_id, recorded_at) and (market_id, link_id, recorded_at).
    const byCode = await tx.marketingOrderSource.findMany({
      where: {
        marketId,
        tenantId,
        partnerId: { in: partnerIds },
        recordedAt: { gte: toDate(partnerWindow.from), lt: toDate(partnerWindow.to) },
      },
      select: { orderId: true, partnerId: true, friendInvite: true },
      take: limit,
    });
    const opened = await tx.marketingOrderSource.findMany({
      where: { marketId, tenantId, linkId: { in: linkIds } },
      select: {
        orderId: true,
        linkId: true,
        partnerId: true,
        friendInvite: true,
        recordedAt: true,
      },
      take: limit,
    });
    // An order with a partner's code is that partner's, whatever link came before it.
    const codeRan = await this.codeRanFor(market, opened);
    // At the limit some rows were not read: too many, whatever a filter would leave.
    const byLink = opened.filter((row) => opened.length === limit || !codeRan(row));
    const sourced = (
      row: { readonly orderId: string; readonly friendInvite: boolean },
      partnerId: string | null,
      linkId: string | null,
    ): CampaignSourcedOrder => {
      const { source, friendIfFirst } = sourceOf({
        partnerId: partnerId as Id<'CampaignPartner'> | null,
        linkId: linkId as Id<'CampaignLink'> | null,
        friendInvite: row.friendInvite,
      });
      // Both reads name a code or a link.
      return { orderId: row.orderId as Id<'Order'>, source: source!, friendIfFirst };
    };
    return [
      ...byCode.map((row) => sourced(row, row.partnerId, null)),
      ...byLink.map((row) => sourced(row, null, row.linkId)),
    ].slice(0, limit);
  }

  async sourcesIn(
    market: MarketContext,
    window: OrderSourcesWindow,
    limit: number,
  ): Promise<readonly PeriodSourcedOrder[] | null> {
    const { marketId, tenantId } = market;
    // By (market_id, recorded_at).
    const rows = await this.prisma.tx(market).marketingOrderSource.findMany({
      where: {
        marketId,
        tenantId,
        recordedAt: { gte: toDate(window.from), lt: toDate(window.to) },
      },
      select: {
        orderId: true,
        partnerId: true,
        linkId: true,
        friendInvite: true,
        recordedAt: true,
      },
      take: limit,
    });
    if (rows.length === limit) return null;
    const codeRan = await this.codeRanFor(market, rows);
    return rows
      .map((row) => ({
        orderId: row.orderId as Id<'Order'>,
        ...sourceOf({
          partnerId: codeRan(row) ? (row.partnerId as Id<'CampaignPartner'>) : null,
          linkId: row.linkId as Id<'CampaignLink'> | null,
          friendInvite: row.friendInvite,
        }),
      }))
      .filter(({ source, friendIfFirst }) => source !== null || friendIfFirst);
  }

  async linksForReport(
    market: MarketContext,
    ids: readonly Id<'CampaignLink'>[],
  ): Promise<readonly LinkForReport[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).marketingCampaignLink.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: { id: true, label: true, campaign: { select: { id: true, name: true } } },
    });
    return rows.map(({ id, label, campaign }) => ({
      id: id as Id<'CampaignLink'>,
      label,
      campaignId: campaign.id as Id<'Campaign'>,
      campaignName: campaign.name,
    }));
  }

  /**
   * Whether the order was placed with a partner's code while the campaign of that code ran: before
   * and after it the code is nobody's.
   */
  private async codeRanFor(market: MarketContext, orders: readonly CodedOrder[]) {
    const partnerIds = [...new Set(orders.flatMap(({ partnerId }) => partnerId ?? []))];
    const partners = await this.prisma.tx(market).marketingCampaignPartner.findMany({
      where: { marketId: market.marketId, id: { in: partnerIds } },
      select: { id: true, campaign: { select: { status: true, startsAt: true, endsAt: true } } },
    });
    const campaignOf = new Map(partners.map(({ id, campaign }) => [id, campaign]));
    return ({ partnerId, recordedAt }: CodedOrder): boolean => {
      const campaign = partnerId === null ? undefined : campaignOf.get(partnerId);
      return (
        campaign !== undefined &&
        campaign.status !== 'DRAFT' &&
        recordedAt >= campaign.startsAt &&
        recordedAt < campaign.endsAt
      );
    };
  }
}

/**
 * A delete of a row nobody used. An opening or an order stored after the statement looked makes the
 * foreign key (23503) refuse it; that aborts the unit, which the caller ends with an `err`.
 */
export async function removedUnused(
  remove: () => Promise<{ readonly count: number }>,
): Promise<'removed' | 'in-use' | 'none'> {
  try {
    return (await remove()).count === 1 ? 'removed' : 'none';
  } catch (error) {
    if (isForeignKeyViolation(error)) return 'in-use';
    throw error;
  }
}

/** The SQLSTATE of a statement, read where the driver adapter puts it (as catalog's images do). */
function isForeignKeyViolation(error: unknown): boolean {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } })
    ?.meta;
  return meta?.driverAdapterError?.cause?.originalCode === '23503';
}
