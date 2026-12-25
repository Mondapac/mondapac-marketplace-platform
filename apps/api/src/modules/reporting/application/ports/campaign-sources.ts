import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';
import type {
  CampaignForReport,
  CampaignForReportFailure,
  OrderSourcesForReport,
  OrderSourcesForReportFailure,
  ShopReferralFigures,
} from '../../../marketing';
import type { InstantWindow } from '../../domain/period';

/** What marketing knows of its campaigns, read as the caller: marketing checks its own key. */
export interface CampaignSources {
  campaign(
    context: CallContext,
    campaignId: string,
  ): Promise<Result<CampaignForReport, CampaignForReportFailure>>;
  /** Where the orders placed in the window came from. */
  orderSources(
    context: CallContext,
    window: InstantWindow,
  ): Promise<Result<OrderSourcesForReport, OrderSourcesForReportFailure>>;
  /** The shops that shops brought, in the window and now. */
  shopReferrals(
    context: CallContext,
    window: InstantWindow,
  ): Promise<Result<ShopReferralFigures, AccessDenied>>;
}

export const CAMPAIGN_SOURCES = Symbol('reporting.CampaignSources');
