import { ApiProperty } from '@nestjs/swagger';
import type { OccasionDatesRecord } from '../application/use-cases/confirm-occasion-dates.use-case';
import type { CampaignListCounts } from '../application/use-cases/count-campaigns.use-case';
import {
  CAMPAIGN_LIST_VIEWS,
  type CampaignListPage,
  type CampaignListRow,
} from '../application/use-cases/list-campaigns.use-case';
import type { CampaignFormOptions } from '../application/use-cases/view-campaign-form-options.use-case';
import type {
  CampaignContentItem,
  CampaignDetails,
  CampaignPart,
} from '../application/use-cases/view-campaign.use-case';
import type { MarketingCalendar } from '../application/use-cases/view-marketing-calendar.use-case';
import type { ContentCampaignsView } from '../application/use-cases/view-popup-campaigns.use-case';
import { BUDGET_LEVELS } from '../domain/budget';
import {
  CAMPAIGN_GOALS,
  CAMPAIGN_KINDS,
  CAMPAIGN_STATES,
  type CampaignRecord,
  type CampaignState,
} from '../domain/campaign';
import { CONTENT_ISSUES, CONTENT_KINDS } from '../domain/content';
import type { OccasionsPage } from '../application/use-cases/view-occasions.use-case';
import type { MarketOccasion } from '../domain/occasion-list';
import type { CalendarOccasion, Occasion } from '../domain/occasion';
import { OFFER_ISSUES } from '../domain/readiness';

// Bodies of the marketing routes. Amounts are digit strings of minor units (ADR-0007); instants are
// ISO 8601 in UTC; the days of an occasion are calendar days of the Market.

export class CampaignOccasionBody {
  @ApiProperty() key!: string;
  @ApiProperty() year!: number;
}

export class CampaignTermsRequest {
  @ApiProperty({ maxLength: 120 }) name!: string;
  @ApiProperty({ enum: [...CAMPAIGN_GOALS] }) goal!: string;
  @ApiProperty({ enum: [...CAMPAIGN_KINDS] }) kind!: string;
  @ApiProperty({ nullable: true, required: false, type: CampaignOccasionBody })
  occasion?: CampaignOccasionBody | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Required; minor units above zero, or null for no total limit.',
  })
  budgetMinor!: string | null;
  @ApiProperty({
    required: false,
    type: [String],
    description: 'Delivery zones: 1 to 50 for LOCAL, none for the other kinds.',
  })
  zones?: string[];
}
/** The keys of {@link CampaignTermsRequest}. */
export const CAMPAIGN_TERM_KEYS = [
  'name',
  'goal',
  'kind',
  'occasion',
  'startsAt',
  'endsAt',
  'budgetMinor',
  'zones',
] as const;

export class CampaignEditRequest extends CampaignTermsRequest {
  @ApiProperty({ description: 'The version the campaign was read at.' }) expectedVersion!: number;
}
export class CampaignVersionRequest {
  @ApiProperty({ description: 'The version the campaign was read at.' }) expectedVersion!: number;
}
export class CampaignPromotionsRequest extends CampaignVersionRequest {
  @ApiProperty({ type: [String], description: 'All promotions of the campaign; at most 50.' })
  promotionIds!: string[];
}
export class CampaignContentRefBody {
  @ApiProperty({ enum: [...CONTENT_KINDS] }) kind!: string;
  @ApiProperty({ format: 'uuid', description: 'For a SLIDE, the slider that holds it.' })
  id!: string;
  @ApiProperty({ nullable: true, required: false, type: String, format: 'uuid' })
  slideId?: string | null;
}
export class CampaignContentRequest extends CampaignVersionRequest {
  @ApiProperty({
    type: [CampaignContentRefBody],
    description: 'All site content of the campaign; at most 50.',
  })
  content!: CampaignContentRefBody[];
}
export class OccasionDatesRequest {
  @ApiProperty({ format: 'date' }) startsOn!: string;
  @ApiProperty({ format: 'date', description: 'The last day, included.' }) endsOn!: string;
}

export class CampaignBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: [...CAMPAIGN_GOALS] }) goal!: string;
  @ApiProperty({ enum: [...CAMPAIGN_KINDS] }) kind!: string;
  @ApiProperty({ nullable: true, type: CampaignOccasionBody })
  occasion!: CampaignOccasionBody | null;
  @ApiProperty({ enum: [...CAMPAIGN_STATES] }) state!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null: no total limit.' })
  budgetMinor!: string | null;
  @ApiProperty({
    type: String,
    description: 'What the platform paid through the promotions while the campaign ran.',
  })
  spentMinor!: string;
  @ApiProperty({ enum: [...BUDGET_LEVELS], description: 'NEAR: 80% of the budget is used.' })
  budgetLevel!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When spentMinor was read (every 5 minutes); null before the campaign runs.',
  })
  spentCheckedAt!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [String] }) zones!: readonly string[];
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export function campaignBody(campaign: CampaignRecord, state: CampaignState): CampaignBody {
  return {
    id: campaign.id,
    name: campaign.name,
    goal: campaign.goal,
    kind: campaign.kind,
    occasion: campaign.occasion,
    state,
    startsAt: campaign.startsAt.toString(),
    endsAt: campaign.endsAt.toString(),
    budgetMinor: campaign.budgetMinor?.toString() ?? null,
    spentMinor: campaign.spend.minor.toString(),
    budgetLevel: campaign.spend.level,
    spentCheckedAt: campaign.spend.checkedAt?.toString() ?? null,
    currency: campaign.currency,
    zones: campaign.zones,
    version: campaign.version,
    createdAt: campaign.createdAt.toString(),
    updatedAt: campaign.updatedAt.toString(),
  };
}

export class CampaignListRowBody extends CampaignBody {
  @ApiProperty({ nullable: true, type: String }) occasionName!: string | null;
  @ApiProperty() promotionCount!: number;
}
export class CampaignListPageBody {
  @ApiProperty({ enum: [...CAMPAIGN_LIST_VIEWS] }) view!: string;
  @ApiProperty({ type: [CampaignListRowBody] }) items!: CampaignListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}
export class CampaignListCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: CampaignListCounts;
}

const listRowBody = (row: CampaignListRow): CampaignListRowBody => ({
  ...campaignBody(row.campaign, row.state),
  occasionName: row.occasionName,
  promotionCount: row.promotionCount,
});
export const campaignListPageBody = (page: CampaignListPage): CampaignListPageBody => ({
  view: page.view,
  items: page.items.map(listRowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export class CampaignOfferBody {
  @ApiProperty() name!: string;
  @ApiProperty() type!: string;
  @ApiProperty({ nullable: true, type: String }) code!: string | null;
  @ApiProperty() funding!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty() testMode!: boolean;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) budgetMinor!: string | null;
  @ApiProperty({ type: String }) spentMinor!: string;
  @ApiProperty({ type: String }) platformSpentMinor!: string;
  @ApiProperty({ description: 'Sellers in a shared promotion; 0 for the other kinds.' })
  joinedSellers!: number;
}
export class CampaignPartBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({
    nullable: true,
    type: CampaignOfferBody,
    description: 'Null: the promotion cannot be found any more.',
  })
  offer!: CampaignOfferBody | null;
  @ApiProperty({
    type: String,
    description: 'What the platform paid through it for this campaign.',
  })
  countedMinor!: string;
  @ApiProperty({ enum: [...OFFER_ISSUES], isArray: true, description: 'Empty: ready.' })
  issues!: readonly string[];
}
export class CampaignPartsBody {
  @ApiProperty({
    enum: ['read', 'denied', 'off', 'unavailable'],
    description:
      'read, or why the promotions are not shown: no promotions.promotion.manage, promotions are ' +
      'off in the Market, or they cannot be read now.',
  })
  state!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ nullable: true, type: Number }) notReady!: number | null;
  @ApiProperty({ type: [CampaignPartBody] }) items!: CampaignPartBody[];
}
export class CampaignContentFactsBody {
  @ApiProperty({ description: 'Of the page, popup or showcase, or of the slider.' }) name!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "A page's address or a slide's words.",
  })
  detail!: string | null;
  @ApiProperty({
    enum: ['draft', 'pending', 'scheduled', 'live', 'ended', 'paused', 'archived'],
  })
  status!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) startsAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: [String],
    description: 'Delivery zones of a popup, empty for all; null: it cannot be limited to zones.',
  })
  areas!: readonly string[] | null;
}
export class CampaignContentItemBody {
  @ApiProperty({ enum: [...CONTENT_KINDS] }) kind!: string;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) slideId!: string | null;
  @ApiProperty({
    enum: ['read', 'denied', 'unavailable'],
    description: 'read, or why it is not shown: no key to read its kind, or an outage.',
  })
  state!: string;
  @ApiProperty({
    nullable: true,
    type: CampaignContentFactsBody,
    description: 'Null: not read, or (issue `missing`) it does not exist any more.',
  })
  content!: CampaignContentFactsBody | null;
  @ApiProperty({ enum: [...CONTENT_ISSUES], isArray: true, description: 'Empty: ready.' })
  issues!: readonly string[];
  @ApiProperty({
    description:
      'Buyers do not see it now: no planned campaign that holds it runs. Always false for a page, ' +
      'and while the Market does not show content by campaign dates.',
  })
  hidden!: boolean;
}
export class CampaignContentBody {
  @ApiProperty({ description: 'How many of those that were read are not ready.' })
  notReady!: number;
  @ApiProperty({
    description:
      'The Market shows popups, slides and showcases only while a planned campaign that holds them runs.',
  })
  byCampaignDates!: boolean;
  @ApiProperty({ type: [CampaignContentItemBody] }) items!: CampaignContentItemBody[];
}
export class HoldingCampaignBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['SCHEDULED', 'RUNNING', 'ENDED'] }) state!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
}
export class ContentCampaignsItemBody {
  @ApiProperty({ format: 'uuid', description: 'Of the popup, showcase or slide.' }) id!: string;
  @ApiProperty({ description: 'No campaign that holds it runs now, so buyers do not see it.' })
  hidden!: boolean;
  @ApiProperty({ type: [HoldingCampaignBody], description: 'The earliest start first.' })
  campaigns!: HoldingCampaignBody[];
}
export class ContentCampaignsBody {
  @ApiProperty({ description: 'The Market shows this content by the dates of its campaigns.' })
  byCampaignDates!: boolean;
  @ApiProperty({
    type: [ContentCampaignsItemBody],
    description: 'Only what a planned campaign holds; empty while `byCampaignDates` is false.',
  })
  items!: ContentCampaignsItemBody[];
}
export const contentCampaignsBody = (view: ContentCampaignsView): ContentCampaignsBody => ({
  byCampaignDates: view.byCampaignDates,
  items: view.items.map(({ id, hidden, campaigns }) => ({
    id,
    hidden,
    campaigns: campaigns.map(({ id: campaignId, name, state, startsAt, endsAt }) => ({
      id: campaignId,
      name,
      state,
      startsAt: startsAt.toString(),
      endsAt: endsAt.toString(),
    })),
  })),
});
export class CampaignDetailsBody extends CampaignBody {
  @ApiProperty({ nullable: true, type: String }) occasionName!: string | null;
  @ApiProperty({ type: CampaignPartsBody }) offers!: CampaignPartsBody;
  @ApiProperty({ type: CampaignContentBody }) content!: CampaignContentBody;
}

const partBody = ({
  promotionId,
  offer,
  countedMinor,
  issues,
}: CampaignPart): CampaignPartBody => ({
  promotionId,
  offer:
    offer === null
      ? null
      : {
          name: offer.name,
          type: offer.type,
          code: offer.code,
          funding: offer.funding,
          status: offer.status,
          startsAt: offer.startsAt.toString(),
          endsAt: offer.endsAt?.toString() ?? null,
          testMode: offer.testMode,
          currency: offer.currency,
          budgetMinor: offer.budgetMinor?.toString() ?? null,
          spentMinor: offer.spentMinor.toString(),
          platformSpentMinor: offer.platformSpentMinor.toString(),
          joinedSellers: offer.joinedSellers,
        },
  countedMinor: countedMinor.toString(),
  issues,
});
const contentItemBody = (item: CampaignContentItem): CampaignContentItemBody => ({
  kind: item.kind,
  id: item.id,
  slideId: item.slideId,
  state: item.state,
  content:
    item.content === null
      ? null
      : {
          name: item.content.name,
          detail: item.content.detail,
          status: item.content.status,
          startsAt: item.content.startsAt?.toString() ?? null,
          endsAt: item.content.endsAt?.toString() ?? null,
          areas: item.content.areas,
        },
  issues: item.issues,
  hidden: item.hidden,
});
export function campaignDetailsBody(details: CampaignDetails): CampaignDetailsBody {
  const { parts, content } = details;
  return {
    ...campaignBody(details.campaign, details.state),
    occasionName: details.occasion?.name ?? null,
    offers:
      parts.state === 'read'
        ? {
            state: parts.state,
            count: parts.items.length,
            notReady: parts.notReady,
            items: parts.items.map(partBody),
          }
        : {
            state: parts.state,
            count: parts.count,
            notReady: null,
            items: [],
          },
    content: {
      notReady: content.notReady,
      byCampaignDates: content.byCampaignDates,
      items: content.items.map(contentItemBody),
    },
  };
}

export class OccasionBody {
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'When it usually falls, in words.' }) when!: string;
  @ApiProperty({ type: [String] }) categories!: readonly string[];
  @ApiProperty() leadWeeks!: number;
  @ApiProperty() suggestedText!: string;
}
export class CampaignFormOptionsBody {
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({ type: String, description: 'A budget above this needs a fresh two-step code.' })
  budgetStepUpMinor!: string;
  @ApiProperty({ type: [OccasionBody] }) occasions!: OccasionBody[];
  @ApiProperty({
    type: [OccasionBody],
    description: 'Hidden ones, which older campaigns may have; not offered to a new choice.',
  })
  earlierOccasions!: OccasionBody[];
}
const occasionBody = (occasion: Occasion): OccasionBody => ({
  key: occasion.key,
  name: occasion.name,
  when: occasion.when,
  categories: occasion.categories,
  leadWeeks: occasion.leadWeeks,
  suggestedText: occasion.suggestedText,
});
export const campaignFormOptionsBody = (options: CampaignFormOptions): CampaignFormOptionsBody => ({
  currency: options.currency,
  timeZone: options.timeZone,
  budgetStepUpMinor: options.budgetStepUpMinor.toString(),
  occasions: options.occasions.map(occasionBody),
  earlierOccasions: options.earlierOccasions.map(occasionBody),
});

export class CalendarOccasionBody extends OccasionBody {
  @ApiProperty() year!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date',
    description: 'Null with endsOn and prepareFrom: an admin has not confirmed this year yet.',
  })
  startsOn!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date' }) endsOn!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date' }) prepareFrom!: string | null;
}
export class MarketingCalendarBody {
  @ApiProperty({ format: 'date' }) from!: string;
  @ApiProperty({ format: 'date' }) to!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({ type: [CampaignBody] }) campaigns!: CampaignBody[];
  @ApiProperty({ description: 'There are more campaigns than shown.' }) truncated!: boolean;
  @ApiProperty({ type: [CalendarOccasionBody] }) occasions!: CalendarOccasionBody[];
}
const calendarOccasionBody = (one: CalendarOccasion): CalendarOccasionBody => ({
  ...occasionBody(one.occasion),
  year: one.year,
  startsOn: one.dates?.startsOn.toString() ?? null,
  endsOn: one.dates?.endsOn.toString() ?? null,
  prepareFrom: one.dates?.prepareFrom.toString() ?? null,
});
export const marketingCalendarBody = (calendar: MarketingCalendar): MarketingCalendarBody => ({
  from: calendar.from.toString(),
  to: calendar.to.toString(),
  timeZone: calendar.timeZone,
  campaigns: calendar.campaigns.map(({ campaign, state }) => campaignBody(campaign, state)),
  truncated: calendar.truncated,
  occasions: calendar.occasions.map(calendarOccasionBody),
});

export class OccasionDatesBody {
  @ApiProperty() key!: string;
  @ApiProperty() year!: number;
  @ApiProperty({ format: 'date' }) startsOn!: string;
  @ApiProperty({ format: 'date' }) endsOn!: string;
}
export const occasionDatesBody = (dates: OccasionDatesRecord): OccasionDatesBody => ({
  key: dates.key,
  year: dates.year,
  startsOn: dates.startsOn.toString(),
  endsOn: dates.endsOn.toString(),
});

export const OCCASION_TERM_KEYS = [
  'name',
  'when',
  'categories',
  'leadWeeks',
  'suggestedText',
  'shown',
] as const;
export class OccasionYearDatesRequest extends OccasionDatesRequest {
  @ApiProperty({ description: 'The year the occasion starts in.' }) year!: number;
}
export class OccasionTermsRequest {
  @ApiProperty({ maxLength: 60 }) name!: string;
  @ApiProperty({ maxLength: 120, description: 'When it usually falls, in words.' }) when!: string;
  @ApiProperty({ type: [String], maxItems: 12 }) categories!: string[];
  @ApiProperty({ minimum: 0, maximum: 26 }) leadWeeks!: number;
  @ApiProperty({ maxLength: 200, description: 'May be empty.' }) suggestedText!: string;
  @ApiProperty({ description: 'Off: not offered to new campaigns and not in the calendar.' })
  shown!: boolean;
  @ApiProperty({
    required: false,
    nullable: true,
    type: OccasionYearDatesRequest,
    description: 'The days in one year, confirmed with the same save.',
  })
  dates?: OccasionYearDatesRequest | null;
}
export class OccasionEditRequest extends OccasionTermsRequest {
  @ApiProperty({ description: 'The version it was read at; 0 for one nobody changed yet.' })
  expectedVersion!: number;
}
export class MarketOccasionBody extends OccasionBody {
  @ApiProperty() shown!: boolean;
  @ApiProperty() version!: number;
}
export class OccasionRowBody extends MarketOccasionBody {
  @ApiProperty({ description: 'Campaigns that have it; one with any cannot be removed.' })
  campaigns!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date',
    description: 'Null with endsOn: an admin has not confirmed this year yet.',
  })
  startsOn!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date' }) endsOn!: string | null;
}
export class OccasionsPageBody {
  @ApiProperty() year!: number;
  @ApiProperty({ type: [OccasionRowBody] }) occasions!: OccasionRowBody[];
}
export const marketOccasionBody = (one: MarketOccasion): MarketOccasionBody => ({
  ...occasionBody(one),
  shown: one.shown,
  version: one.version,
});
export const occasionsPageBody = (page: OccasionsPage): OccasionsPageBody => ({
  year: page.year,
  occasions: page.occasions.map(({ occasion, campaigns, dates }) => ({
    ...marketOccasionBody(occasion),
    campaigns,
    startsOn: dates?.startsOn.toString() ?? null,
    endsOn: dates?.endsOn.toString() ?? null,
  })),
});
