import type { CallContext, Id } from '@mondapac/shared-kernel';
import { isActingAs } from '../../../platform/authz';

/**
 * The customer who may use their own credit now: the session's account. Null for any other actor
 * and for an admin acting as the customer, who never spends a customer's credit (fail closed).
 */
export function spendingCustomer(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'customer' && !isActingAs(actor)
    ? actor.accountId
    : null;
}
