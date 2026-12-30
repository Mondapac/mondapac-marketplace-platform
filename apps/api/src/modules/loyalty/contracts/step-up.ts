import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Publishing a version of the points program, taking one back before it starts, and letting buyers
 * turn points into rewards again after a stop: always (R15). The use cases spend the proof in the
 * unit that writes the change, so no route has `@RequiresStepUp`.
 */
export const LOYALTY_PROGRAM_STEP_UP = 'loyalty.program.publish';

/** Correcting a buyer's points by hand, also when it then waits for a second admin: always. */
export const LOYALTY_POINTS_CORRECT_STEP_UP = 'loyalty.points.correct';

/** Exporting the members of the points program: always. */
export const LOYALTY_MEMBER_EXPORT_STEP_UP = 'loyalty.member.export';

export const LOYALTY_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: LOYALTY_PROGRAM_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: LOYALTY_POINTS_CORRECT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: LOYALTY_MEMBER_EXPORT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // One code is for one change of one limit: the limit, the amount and what it follows, or the id.
  ...['change', 'approve', 'cancel'].map((verb) => ({
    key: `loyalty.points-limit.${verb}`,
    defaultRequired: true,
    locked: true,
    audience: 'admin' as const,
    subjectBound: true as const,
  })),
];

export const LOYALTY_LIMIT_STEP_UPS = {
  change: 'loyalty.points-limit.change',
  approve: 'loyalty.points-limit.approve',
  cancel: 'loyalty.points-limit.cancel',
} as const;
