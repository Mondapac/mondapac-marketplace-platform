import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CampaignSourcedOrder,
  LinkForReport,
  OrderSourcesWindow,
  PeriodSourcedOrder,
} from '../../contracts/marketing-report.facade';
import type { CampaignRecord } from '../../domain/campaign';
import type {
  CampaignLinkRecord,
  CampaignPartnerRecord,
  OrderSourceRecord,
} from '../../domain/campaign-link';

export interface CountedLink {
  readonly link: CampaignLinkRecord;
  /** How often it was opened while it counted. */
  readonly opens: number;
}

export interface LinkWithCampaign {
  readonly link: CampaignLinkRecord;
  readonly campaign: Pick<CampaignRecord, 'status' | 'startsAt' | 'endsAt'>;
}

/** Why a row cannot be removed, or that it was: a change that was faster is `changed`. */
export type Removal = 'removed' | 'changed' | 'in-use';

/**
 * The links and partner codes of campaigns, how often a link was opened, and where each order came
 * from. A change names the version it was decided on: `false` means nothing was written.
 */
export interface CampaignLinkRepository {
  /** Earliest first. */
  linksOf(market: MarketContext, campaignId: Id<'Campaign'>): Promise<readonly CountedLink[]>;
  findLink(market: MarketContext, id: Id<'CampaignLink'>): Promise<CampaignLinkRecord | null>;
  findBySlug(market: MarketContext, slug: string): Promise<LinkWithCampaign | null>;
  /** `false`: the address is taken in the Market. */
  insertLink(market: MarketContext, link: CampaignLinkRecord): Promise<boolean>;
  /** Writes `link` over the stored row of version `link.version - 1`. */
  updateLink(market: MarketContext, link: CampaignLinkRecord): Promise<boolean>;
  /** Only a link nobody opened and no order came from is removed. */
  removeLink(market: MarketContext, id: Id<'CampaignLink'>, version: number): Promise<Removal>;
  /** Adds one to the link's opens of the day, in the database, so no count is lost. */
  addOpen(market: MarketContext, id: Id<'CampaignLink'>, day: Temporal.PlainDate): Promise<void>;

  /** Earliest first. */
  partnersOf(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
  ): Promise<readonly CampaignPartnerRecord[]>;
  findPartner(
    market: MarketContext,
    id: Id<'CampaignPartner'>,
  ): Promise<CampaignPartnerRecord | null>;
  /** The partner of the first of these promotions that is a partner's code. */
  partnerOfAny(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<CampaignPartnerRecord | null>;
  /** `false`: the code already belongs to a partner. */
  insertPartner(market: MarketContext, partner: CampaignPartnerRecord): Promise<boolean>;
  updatePartner(market: MarketContext, partner: CampaignPartnerRecord): Promise<boolean>;
  /** Only a partner no order came from is removed. */
  removePartner(
    market: MarketContext,
    id: Id<'CampaignPartner'>,
    version: number,
  ): Promise<Removal>;

  /** Written once per order: a second call changes nothing. */
  recordSource(market: MarketContext, source: OrderSourceRecord): Promise<void>;
  /**
   * The orders whose one source (`sourceOf`) is a link of the campaign, or a partner code of it when
   * the order was placed in the half-open window. A code used while its own campaign did not run
   * leaves the order to the link. Whether a friend's invite takes an order from its link depends on
   * it being a first order, so that is told, not decided. At most `limit`, in no order.
   */
  sourcedOrders(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
    partnerWindow: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    limit: number,
  ): Promise<readonly CampaignSourcedOrder[]>;
  /**
   * The orders placed in the window with their one source, by the rules of {@link sourcedOrders} but
   * over all campaigns; one that nothing brought is left out. Null when `limit` rows or more are there.
   */
  sourcesIn(
    market: MarketContext,
    window: OrderSourcesWindow,
    limit: number,
  ): Promise<readonly PeriodSourcedOrder[] | null>;
  /** The names of the links and of their campaigns. */
  linksForReport(
    market: MarketContext,
    ids: readonly Id<'CampaignLink'>[],
  ): Promise<readonly LinkForReport[]>;
}

export const CAMPAIGN_LINK_REPOSITORY = Symbol('MARKETING_CAMPAIGN_LINK_REPOSITORY');
