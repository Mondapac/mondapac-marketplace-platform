import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * The step-up actions certification owns. Both are admin actions with a locked rule, and both are
 * spent inside the use case's own unit, so no route carries `@RequiresStepUp`.
 *
 * `certification.type.self-approve`: the proposer of a new type, or of a reactivation, approves it
 * alone while the Market's rule allows it. The code is bound to one proposal
 * (`selfApprovalSubject`), so it never opens another type or a proposal that has since changed.
 *
 * `certification.type-approval-rule.change`: changing that rule, in either direction.
 */
export const CERTIFICATION_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: 'certification.type-approval-rule.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'certification.type.self-approve',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];

export const CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP = 'certification.type.self-approve';
export const CERTIFICATION_TYPE_APPROVAL_RULE_STEP_UP = 'certification.type-approval-rule.change';
