import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of loyalty (marketing plan PR 6.2, members and corrections PR 6.6). Every
// key is protected: the program is a promise of the platform's money.

/** See the rates and rewards of the points program, their cost and history. Protected. */
export const LOYALTY_PROGRAM_VIEW = definePermission('loyalty', {
  key: 'loyalty.program.view',
  scope: 'platform',
  protected: true,
});

/** Publish or cancel a change of the points program, name the points, stop their use. Protected. */
export const LOYALTY_PROGRAM_PUBLISH = definePermission('loyalty', {
  key: 'loyalty.program.publish',
  scope: 'platform',
  protected: true,
});

/** See who has points, how many and how they came and went. Protected. */
export const LOYALTY_MEMBER_VIEW = definePermission('loyalty', {
  key: 'loyalty.member.view',
  scope: 'platform',
  protected: true,
});

/** Export the members of the points program with their points. Protected. */
export const LOYALTY_MEMBER_EXPORT = definePermission('loyalty', {
  key: 'loyalty.member.export',
  scope: 'platform',
  protected: true,
});

/** Give a buyer points or take them by hand, within the limits, and approve more. Protected. */
export const LOYALTY_POINTS_CORRECT = definePermission('loyalty', {
  key: 'loyalty.points.correct',
  scope: 'platform',
  protected: true,
});

/** Share a saved filter of the members list with the other admins. Protected. */
export const LOYALTY_SAVED_FILTER_SHARE = definePermission('loyalty', {
  key: 'loyalty.saved-filter.share',
  scope: 'platform',
  protected: true,
});

export const LOYALTY_PERMISSIONS = declarePermissions('loyalty', [
  LOYALTY_MEMBER_EXPORT,
  LOYALTY_MEMBER_VIEW,
  LOYALTY_POINTS_CORRECT,
  LOYALTY_PROGRAM_PUBLISH,
  LOYALTY_PROGRAM_VIEW,
  LOYALTY_SAVED_FILTER_SHARE,
]);
