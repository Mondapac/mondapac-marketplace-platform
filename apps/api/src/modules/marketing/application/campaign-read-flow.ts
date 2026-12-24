import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { campaignStateOf, type CampaignRecord, type CampaignState } from '../domain/campaign';
import type { Occasion } from '../domain/occasion';
import { offerIssues, type OfferIssue } from '../domain/readiness';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { CampaignOfferView, OffersUnread } from './ports/campaign-offers';
import { campaignIdOf, opened } from './shared';

export interface CampaignPart {
  readonly promotionId: Id<'Promotion'>;
  /** Null: the promotion cannot be found any more. */
  readonly offer: CampaignOfferView | null;
  readonly issues: readonly OfferIssue[];
}

/** The offers of a campaign, or why they cannot be shown; the campaign itself is shown anyway. */
export type CampaignParts =
  | {
      readonly state: 'read';
      readonly items: readonly CampaignPart[];
      /** How many parts are not ready. */
      readonly notReady: number;
      /** What the platform spent through these offers so far, in the campaign's currency. */
      readonly platformSpentMinor: bigint;
    }
  | { readonly state: OffersUnread; readonly count: number };

export interface CampaignDetails {
  readonly campaign: CampaignRecord;
  readonly state: CampaignState;
  readonly occasion: Occasion | null;
  readonly parts: CampaignParts;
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
    { readonly campaign: CampaignRecord; readonly promotionIds: readonly Id<'Promotion'>[] },
    MarketingFailure
  >(
    context.market,
    async () => {
      const campaign = await deps.campaigns.find(context.market, id.value);
      if (campaign === null) return err({ code: 'marketing.not-found' });
      const promotionIds = await deps.campaigns.promotionIdsOf(context.market, id.value);
      return ok({ campaign, promotionIds });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { campaign, promotionIds } = read.value;
  const { occasions } = open.value.settings;
  return ok({
    campaign,
    state: campaignStateOf(campaign, deps.clock.now()),
    occasion: occasions.find((one) => one.key === campaign.occasion?.key) ?? null,
    parts: await partsOf(deps, context, campaign, promotionIds),
  });
}

async function partsOf(
  deps: MarketingDependencies,
  context: CallContext,
  campaign: CampaignRecord,
  promotionIds: readonly Id<'Promotion'>[],
): Promise<CampaignParts> {
  const offers = await deps.offers.describe(context, promotionIds);
  if (!offers.ok) return { state: offers.error, count: promotionIds.length };
  const items = promotionIds.map((promotionId) => {
    const offer = offers.value.get(promotionId) ?? null;
    return { promotionId, offer, issues: offerIssues(campaign, offer) };
  });
  return {
    state: 'read',
    items,
    notReady: items.filter((item) => item.issues.length > 0).length,
    platformSpentMinor: items.reduce(
      (sum, { offer }) =>
        offer?.currency === campaign.currency ? sum + offer.platformSpentMinor : sum,
      0n,
    ),
  };
}

export interface CampaignFormOptions {
  readonly currency: string;
  readonly timeZone: string;
  readonly budgetStepUpMinor: bigint;
  readonly occasions: readonly Occasion[];
}

/** What the campaign form must know about the Market. */
export function campaignFormOptions(
  deps: MarketingDependencies,
  context: CallContext,
): Result<CampaignFormOptions, MarketingFailure> {
  const open = opened(deps, context);
  return open.ok ? ok(open.value.settings) : open;
}
