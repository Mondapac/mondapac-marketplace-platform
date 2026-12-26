// Public contracts of the marketing module (ADR-0008): the permission catalogue, the step-up
// actions and the audit actions. Other modules may import only what this file exports, through
// ../index.ts.
export {
  MARKETING_CAMPAIGN_MANAGE,
  MARKETING_CAMPAIGN_VIEW,
  MARKETING_OWN_SELLER_REFERRAL_MANAGE,
  MARKETING_PERMISSIONS,
  MARKETING_SELLER_REFERRAL_MANAGE,
  MARKETING_SELLER_REFERRAL_VIEW,
} from './permissions';
export {
  MARKETING_CAMPAIGN_BUDGET_STEP_UP,
  MARKETING_CAMPAIGN_EMAIL_STEP_UP,
  MARKETING_SELLER_REFERRAL_TERMS_STEP_UP,
  MARKETING_STEP_UP_ACTIONS,
} from './step-up';
export {
  CAMPAIGN_MAIL_REGISTRY,
  CampaignMailRegistry,
  type CampaignMail,
  type CampaignMailOutcome,
  type CampaignMailReadiness,
  type CampaignMailSampleOutcome,
  type CampaignMailSender,
} from './campaign-mail';
export {
  CAMPAIGN_PUSH_REGISTRY,
  CampaignPushRegistry,
  type CampaignPush,
  type CampaignPushOutcome,
  type CampaignPushReadiness,
  type CampaignPushSampleOutcome,
  type CampaignPushSender,
} from './campaign-push';
export { CampaignBudgetAlerted } from '../domain/events';
export {
  MARKETING_ORDER_SOURCE_FACADE,
  type MarketingOrderSourceFacade,
  type OrderSourceFacts,
} from './marketing-order-source.facade';
export {
  CAMPAIGN_AHEAD_KINDS,
  MARKETING_REPORT_FACADE,
  MAX_CAMPAIGN_ORDERS,
  MAX_PERIOD_ORDERS,
  type CampaignAhead,
  type CampaignForReport,
  type CampaignForReportFailure,
  type CampaignSourcedOrder,
  type LinkForReport,
  type MarketingReportFacade,
  type OrderSourcesForReport,
  type OrderSourcesForReportFailure,
  type OrderSourcesWindow,
  type PeriodSourcedOrder,
  type ShopReferralFigures,
} from './marketing-report.facade';
export { MARKETING_AUDIT_ACTIONS } from '../domain/audit';
export {
  MARKETING_SOURCES_FACADE,
  type MarketingSourcesFacade,
  type SellerSourceFailure,
} from './marketing-sources.facade';
