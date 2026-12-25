import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import { campaignStateOf, type CampaignState } from '../domain/campaign';
import type { ContentKind } from '../domain/content';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { PlannedHolder } from './ports/campaign.repository';
import { invalid } from './shared';

// What the popup, slider and showcase editors say of the campaigns that decide when buyers see a
// piece (marketing plan PR 4.2). The same rule as storefront's campaign display: only planned
// campaigns count, and a piece they hold shows while at least one of them runs.

/** The content a campaign's dates decide on; a page never waits. */
export type DatedContentKind = Exclude<ContentKind, 'PAGE'>;

/** The most pieces of one read: a page of the lists. */
export const MAX_CONTENT_CAMPAIGNS_READ = 100;

export interface HoldingCampaign extends PlannedHolder {
  readonly state: Exclude<CampaignState, 'DRAFT'>;
}

export interface ContentCampaigns {
  /** Of the popup, showcase or slide itself. */
  readonly id: Id<'CampaignContent'>;
  /** No campaign that holds it runs now, so buyers do not see it whatever its own status. */
  readonly hidden: boolean;
  /** Every planned campaign that holds it, over or not, the earliest start first. */
  readonly campaigns: readonly HoldingCampaign[];
}

export interface ContentCampaignsView {
  /** False: the Market does not show content by campaign dates, and nothing was read. */
  readonly byCampaignDates: boolean;
  /** Only the pieces that a planned campaign holds. */
  readonly items: readonly ContentCampaigns[];
}

export interface ContentCampaignsInput {
  readonly ids?: unknown;
}

export type ContentCampaignsDependencies = Pick<
  MarketingDependencies,
  'unitOfWork' | 'campaigns' | 'policy' | 'clock'
>;

function idsOf(raw: unknown): readonly Id<'CampaignContent'>[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CONTENT_CAMPAIGNS_READ) {
    return null;
  }
  const ids = raw.map((one) => (typeof one === 'string' ? parseId<'CampaignContent'>(one) : null));
  const good = ids.flatMap((id) => (id !== null && id.ok ? [id.value] : []));
  return good.length === ids.length ? [...new Set(good)] : null;
}

/** The planned campaigns that hold these pieces, and whether they hide each one now. */
export async function viewContentCampaigns(
  deps: ContentCampaignsDependencies,
  context: CallContext,
  kind: DatedContentKind,
  input: ContentCampaignsInput,
): Promise<Result<ContentCampaignsView, MarketingFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const ids = idsOf(input.ids);
  if (ids === null) return invalid([{ path: 'ids', code: 'value' }]);
  if (deps.policy.settings(market)?.campaignDisplay !== true) {
    return ok({ byCampaignDates: false, items: [] });
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<ContentCampaignsView, MarketingFailure>(
    market,
    async () => {
      const held = await deps.campaigns.plannedHoldersOf(market, kind, ids);
      const items = ids.flatMap((id): ContentCampaigns[] => {
        const campaigns = (held.get(id) ?? []).map((holder) => ({
          ...holder,
          state: campaignStateOf({ ...holder, status: 'PLANNED' }, now) as HoldingCampaign['state'],
        }));
        if (campaigns.length === 0) return [];
        return [{ id, hidden: campaigns.every(({ state }) => state !== 'RUNNING'), campaigns }];
      });
      return ok({ byCampaignDates: true, items });
    },
    { readOnly: true },
  );
}
