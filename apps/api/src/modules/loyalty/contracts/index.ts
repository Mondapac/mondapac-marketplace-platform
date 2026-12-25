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
export { LOYALTY_PERMISSIONS, LOYALTY_PROGRAM_PUBLISH, LOYALTY_PROGRAM_VIEW } from './permissions';
export { LOYALTY_PROGRAM_STEP_UP, LOYALTY_STEP_UP_ACTIONS } from './step-up';
