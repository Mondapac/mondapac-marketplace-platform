// Public contracts of the loyalty module (marketing PR 6.1; ADR-0008, ADR-0065). Other modules may
// import only what this file exports, through ../index.ts.
export { LOYALTY_PRIVACY_FACADE, type LoyaltyPrivacyFacade } from './loyalty-privacy.facade';
export {
  LOYALTY_NOTICE_FACADE,
  type LoyaltyNoticeFacade,
  type NoticeChange,
  type NoticeReward,
  type ProgramNotice,
} from './loyalty-notice.facade';
export {
  LOYALTY_INVITES_FACADE,
  type InvitePointsProgram,
  type LoyaltyInvitesFacade,
} from './loyalty-invites.facade';
export {
  LOYALTY_ENDING_FACADE,
  type EndingPoints,
  type EndingPointsPage,
  type LoyaltyEndingFacade,
} from './loyalty-ending.facade';
export {
  LOYALTY_MEMBERS_FACADE,
  type CustomerPoints,
  type LoyaltyMembersFacade,
} from './loyalty-members.facade';
export {
  LOYALTY_REPORT_FACADE,
  type LoyaltyReportFacade,
  type PointsFigures,
  type PointsLevel,
  type PointsOfBuyers,
} from './loyalty-report.facade';
export { POINTS_REWARD_HARD_MAX_MINOR } from '../domain/points-limits';
export {
  LOYALTY_MEMBER_EXPORT,
  LOYALTY_MEMBER_VIEW,
  LOYALTY_OWN_SHOP_POINTS_MANAGE,
  LOYALTY_PERMISSIONS,
  LOYALTY_POINTS_CORRECT,
  LOYALTY_PROGRAM_PUBLISH,
  LOYALTY_PROGRAM_VIEW,
  LOYALTY_SAVED_FILTER_SHARE,
} from './permissions';
export {
  LOYALTY_MEMBER_EXPORT_STEP_UP,
  LOYALTY_POINTS_CORRECT_STEP_UP,
  LOYALTY_PROGRAM_STEP_UP,
  LOYALTY_STEP_UP_ACTIONS,
} from './step-up';
