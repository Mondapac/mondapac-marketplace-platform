import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type ConsumedStepUp } from '../../../platform/authz';
import { MARKETING_CAMPAIGN_BUDGET_STEP_UP } from '../contracts/step-up';
import type { FieldIssue } from '../domain/campaign';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { MarketingSettings } from './ports/marketing-policy';

export interface OpenedMarketing {
  readonly accountId: Id<'Account'>;
  readonly settings: MarketingSettings;
}

/** An admin acting as themselves, in a Market that configures marketing; else refused. */
export function opened(
  deps: MarketingDependencies,
  context: CallContext,
): Result<OpenedMarketing, MarketingFailure> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'marketing.unavailable' });
  return ok({ accountId: actor.accountId, settings });
}

export const invalid = (fields: readonly FieldIssue[]) =>
  err({ code: 'validation.failed', fields: fields.slice(0, 10) } as const);

/** The campaign id of a route; one that is no id is a campaign that does not exist. */
export function campaignIdOf(raw: unknown): Result<Id<'Campaign'>, MarketingFailure> {
  const id = typeof raw === 'string' ? parseId<'Campaign'>(raw) : null;
  return id !== null && id.ok ? ok(id.value) : err({ code: 'marketing.not-found' });
}

/** Whether the actor is an acting-as session (Login as Seller): the reserved marker on the actor. */
export function isActingAs({ actor }: CallContext): boolean {
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

/** The version the caller read the campaign at. */
export function versionOf(raw: unknown): Result<number, MarketingFailure> {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1
    ? ok(raw)
    : invalid([{ path: 'expectedVersion', code: 'value' }]);
}

/**
 * Spends the admin's fresh proof for a campaign budget, in the caller's open read-write unit, right
 * before the change it allows. On a refusal the caller returns it, so its unit commits nothing.
 */
export async function spendBudgetProof(
  deps: MarketingDependencies,
  context: CallContext,
): Promise<Result<ConsumedStepUp, MarketingFailure>> {
  const spent = await deps.stepUp.consume(context, MARKETING_CAMPAIGN_BUDGET_STEP_UP);
  if (spent.ok) return ok(spent.value);
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey });
  }
  return err({
    code: error.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  });
}
