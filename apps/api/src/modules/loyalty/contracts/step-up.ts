import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Publishing a version of the points program, taking one back before it starts, and letting buyers
 * turn points into rewards again after a stop: always (R15). The use cases spend the proof in the
 * unit that writes the change, so no route has `@RequiresStepUp`.
 */
export const LOYALTY_PROGRAM_STEP_UP = 'loyalty.program.publish';

export const LOYALTY_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: LOYALTY_PROGRAM_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
];
