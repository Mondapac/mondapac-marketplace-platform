import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/**
 * A page of another module that shows a customer's personal data to an admin counts and records it
 * here, like the customer page's own reveals (accounting PR 3.1: a dispute's evidence pack): one
 * hourly limit and one bulk alert per admin, whatever page is used. Both methods run as the admin,
 * a platform admin acting as themselves. Not exposed over HTTP.
 */
export interface CustomersPersonalDataRevealFacade {
  /**
   * Counts one reveal by the admin. Call it before anything is read. A refusal means: show nothing.
   */
  countReveal(
    context: CallContext,
  ): Promise<
    Result<
      true,
      | AccessDenied
      | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
      | { readonly code: 'access.unavailable' }
    >
  >;

  /**
   * Writes "Showed a full address" on the customer's timeline. Key `identity.customer-account.view`.
   * Call it before the data is answered. An account that is no customer of the Market (any more) is
   * `customers.customer-not-found`.
   */
  noteAddressShown(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<true, AccessDenied | { readonly code: 'customers.customer-not-found' }>>;
}

export const CUSTOMERS_PERSONAL_DATA_REVEAL_FACADE = Symbol(
  'CUSTOMERS_PERSONAL_DATA_REVEAL_FACADE',
);
