import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ComingUp, ComingUpQuery } from '../../../../platform/work-queue/coming-up';
import {
  countAdminWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import type { CampaignAhead } from '../../contracts/marketing-report.facade';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { CAMPAIGN_EMAIL_CHANNELS } from '../../domain/campaign-email';
import { modeOf } from '../campaign-email-flow';
import type { CampaignsAheadReader } from '../ports/campaigns-ahead.reader';
import type { MarketingPolicy } from '../ports/marketing-policy';

/**
 * `marketing.list-campaigns-ahead` (dashboard plan PR 3): the campaigns that start or end soon and
 * the campaign emails and notifications about to go out, for the admin dashboard's "Next 7 days".
 * An email that still waits for a second person is not among them, nor one of a channel that is off
 * or in test in the Market: no customer gets it. None in a Market without marketing. Key `marketing.campaign.view`, platform admins acting as themselves only.
 */
export class ListCampaignsAhead extends UseCase<
  ComingUpQuery,
  ComingUp<CampaignAhead>,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.list-campaigns-ahead',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<CampaignsAheadReader> & {
      readonly policy: MarketingPolicy;
    },
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: ComingUpQuery,
  ): Promise<Result<ComingUp<CampaignAhead>, AccessDenied>> {
    return countAdminWorkQueue(this.deps, context, query, async (reader) => {
      const settings = this.deps.policy.settings(context.market);
      if (settings === null) return { items: [], total: 0 };
      const live = CAMPAIGN_EMAIL_CHANNELS.filter(
        (channel) => modeOf(settings.campaignEmails, channel) === 'live',
      );
      return reader.campaignsAhead(context.market, query, live);
    });
  }
}
