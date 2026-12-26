import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { campaignStateOf, type CampaignRecord, type CampaignState } from '../domain/campaign';
import type { Occasion } from '../domain/occasion';
import { isOffered } from '../domain/occasion-list';
import { offerIssues, type OfferIssue } from '../domain/readiness';
import type { ContentRef } from '../domain/content';
import { contentPartOf, type CampaignContentPart } from './campaign-content-flow';
import type { ContentTimes } from './content-times-flow';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import { occasionsOf } from './occasion-list';
import type { OffersUnread, CampaignOfferView } from './ports/campaign-offers';
import type { CampaignLink } from './ports/campaign.repository';
import { campaignIdOf, opened } from './shared';

export interface CampaignPart {
  readonly promotionId: Id<'Promotion'>;
  /** Null: the promotion cannot be found any more. */
  readonly offer: CampaignOfferView | null;
  /** What the platform paid through it for this campaign, at the last budget check. */
  readonly countedMinor: bigint;
  readonly issues: readonly OfferIssue[];
}

/** The offers of a campaign, or why they cannot be shown; the campaign itself is shown anyway. */
export type CampaignParts =
  | {
      readonly state: 'read';
      readonly items: readonly CampaignPart[];
      /** How many parts are not ready. */
      readonly notReady: number;
    }
  | { readonly state: OffersUnread; readonly count: number };

export interface CampaignDetails {
  readonly campaign: CampaignRecord;
  readonly state: CampaignState;
  readonly occasion: Occasion | null;
  readonly parts: CampaignParts;
  /** Its landing pages, popups, slides and showcases. */
  readonly content: CampaignContentPart;
}

/** One campaign with its offers, each with what is not ready about it. */
export async function viewCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly campaignId?: unknown },
): Promise<Result<CampaignDetails, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = campaignIdOf(input.campaignId);
  if (!id.ok) return id;
  const read = await deps.unitOfWork.run<
    {
      readonly campaign: CampaignRecord;
      readonly occasions: readonly Occasion[];
      readonly links: readonly CampaignLink[];
      readonly content: readonly ContentRef[];
      readonly times: ContentTimes;
    },
    MarketingFailure
  >(
    context.market,
    async () => {
      const campaign = await deps.campaigns.find(context.market, id.value);
      if (campaign === null) return err({ code: 'marketing.not-found' });
      const refs = await deps.campaigns.contentOf(context.market, id.value);
      const dated = refs.length > 0 && open.value.settings.campaignDisplay;
      return ok({
        campaign,
        occasions: await occasionsOf(deps, context, open.value.settings),
        links: await deps.campaigns.linksOf(context.market, id.value),
        content: refs,
        times: dated ? await deps.campaigns.plannedTimesOf(context.market, refs) : new Map(),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { campaign, occasions, links, content, times } = read.value;
  return ok({
    campaign,
    state: campaignStateOf(campaign, deps.clock.now()),
    occasion: occasions.find((one) => one.key === campaign.occasion?.key) ?? null,
    parts: await partsOf(deps, context, campaign, links),
    content: await contentPartOf(deps, context, campaign, content, times),
  });
}

async function partsOf(
  deps: MarketingDependencies,
  context: CallContext,
  campaign: CampaignRecord,
  links: readonly CampaignLink[],
): Promise<CampaignParts> {
  const offers = await deps.offers.describe(
    context,
    links.map((link) => link.promotionId),
  );
  if (!offers.ok) return { state: offers.error, count: links.length };
  const items = links.map(({ promotionId, spentMinor }) => {
    const offer = offers.value.get(promotionId) ?? null;
    return { promotionId, offer, countedMinor: spentMinor, issues: offerIssues(campaign, offer) };
  });
  return {
    state: 'read',
    items,
    notReady: items.filter((item) => item.issues.length > 0).length,
  };
}

export interface CampaignFormOptions {
  readonly currency: string;
  readonly timeZone: string;
  readonly budgetStepUpMinor: bigint;
  /** Those a campaign can be made for. */
  readonly occasions: readonly Occasion[];
  /** Those no longer offered, which older campaigns may have; for the filter of the list. */
  readonly earlierOccasions: readonly Occasion[];
}

/** What the campaign form must know about the Market. */
export async function campaignFormOptions(
  deps: MarketingDependencies,
  context: CallContext,
): Promise<Result<CampaignFormOptions, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { currency, timeZone, budgetStepUpMinor } = open.value.settings;
  return deps.unitOfWork.run<CampaignFormOptions, MarketingFailure>(
    context.market,
    async () => {
      const all = await occasionsOf(deps, context, open.value.settings);
      return ok({
        currency,
        timeZone,
        budgetStepUpMinor,
        occasions: all.filter(isOffered),
        earlierOccasions: all.filter((one) => !isOffered(one) && !one.removed),
      });
    },
    { readOnly: true },
  );
}
