import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp, StepUpProofConsumer } from '../../../../platform/authz';

/** Why an admin team or role change did not spend its two-step proof. */
export type AdminStepUpFailure =
  /** The change needs a fresh code for this action: verify one, then repeat the request. */
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  /** The admin has no active two-step factor: set one up first. */
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

/** The proof an admin change spends: the consumer and the registered admin action key. */
export interface AdminStepUpSpend {
  readonly consumer: StepUpProofConsumer;
  readonly actionKey: string;
  /** For an action declared `subjectBound` only: the one record the code was given for. */
  readonly subject?: string;
}

/**
 * Spends the fresh admin proof of one action inside the caller's open read-write unit, right
 * before the change it allows (issue #491, single use; ops test, 29 Nov 2026: the admin team and
 * role changes). The route's `@RequiresStepUp` only checks that a proof exists; this spends it, so
 * one code serves one change. A refusal makes the caller return `err`, so its unit commits nothing.
 */
export async function spendAdminStepUp(
  spend: AdminStepUpSpend,
  context: CallContext,
): Promise<Result<ConsumedStepUp, AdminStepUpFailure>> {
  const spent = await spend.consumer.consume(context, spend.actionKey, spend.subject);
  if (spent.ok) return spent;
  const refusal = spent.error;
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: refusal.code, actionKey: refusal.actionKey });
  }
  return err({
    code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  });
}
