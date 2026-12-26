import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of loyalty (marketing plan PR 6.2). Both keys are protected: the program
// is a promise of the platform's money.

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

export const LOYALTY_PERMISSIONS = declarePermissions('loyalty', [
  LOYALTY_PROGRAM_PUBLISH,
  LOYALTY_PROGRAM_VIEW,
]);
