import type { StepUpRefusal } from '../../../platform/authz';

/** identity's refusal of the step-up, as an admin action of reviews answers it; anything else stays closed. */
export function stepUpFailure(refusal: StepUpRefusal) {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey } as const;
  }
  return {
    code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  } as const;
}
