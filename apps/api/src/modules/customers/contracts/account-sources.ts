import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** Who brought a buyer: another buyer (their code) or a shop (its invite link). */
export type AccountSource =
  | { readonly kind: 'FRIEND'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'SELLER'; readonly sellerId: Id<'Seller'> };

export type AccountSourceFailure = { readonly code: string };

/**
 * The one source of a buyer account (marketing plan PR 3.2; ADR-0065). `marketing` owns the record;
 * `customers` (a shop's invite) and `promotions` (a friend's code) each claim it before they write
 * their own row, so an account is brought by one of them, never by both.
 *
 * The interface is here, in the lowest of the three modules, because `marketing` imports the other
 * two: it registers itself at start, so the dependency stays one-way.
 */
export interface AccountSources {
  /** The signed-in customer's own source, or null. Never inside a unit. */
  ownSource(context: CallContext): Promise<Result<AccountSource | null, AccountSourceFailure>>;
  /**
   * Claims the source for the signed-in customer. `held`: it is theirs, now or already (the same
   * claim can be repeated); `taken`: another source came first. Never inside a unit.
   */
  claimOwn(
    context: CallContext,
    source: AccountSource,
  ): Promise<Result<'held' | 'taken', AccountSourceFailure>>;
  /**
   * The source of a customer, for the Market's system actor. Null also means "an older row is not
   * copied yet". Never inside a unit.
   */
  sourceOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<AccountSource | null, AccountSourceFailure>>;
}

/** The single registration point. Unbound, or an owner that throws, is a failure (fail closed). */
export class AccountSourceRegistry implements AccountSources {
  #owner: AccountSources | null = null;

  register(owner: AccountSources): void {
    if (this.#owner !== null) throw new Error('an owner of the account sources is registered');
    this.#owner = owner;
  }

  ownSource(context: CallContext) {
    return this.#ask((owner) => owner.ownSource(context));
  }

  claimOwn(context: CallContext, source: AccountSource) {
    return this.#ask((owner) => owner.claimOwn(context, source));
  }

  sourceOf(context: CallContext, accountId: Id<'Account'>) {
    return this.#ask((owner) => owner.sourceOf(context, accountId));
  }

  async #ask<T>(
    question: (owner: AccountSources) => Promise<Result<T, AccountSourceFailure>>,
  ): Promise<Result<T, AccountSourceFailure>> {
    if (this.#owner === null) return err({ code: 'access.unavailable' });
    try {
      return await question(this.#owner);
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}

export const ACCOUNT_SOURCE_REGISTRY = Symbol('CUSTOMERS_ACCOUNT_SOURCE_REGISTRY');

/** The most accounts one page of the older rows holds. */
export const SOURCE_PAGE_LIMIT = 500;

/** One buyer whom a shop brought, as `customers` recorded it. */
export interface InvitedCustomer {
  readonly accountId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
  readonly since: Temporal.Instant;
}

/** What `marketing` reads to copy the attributions made before it owned the sources. */
export interface CustomersInvitedFacade {
  /**
   * The active attributions after an account id, by account id, at most `limit` (1 to
   * {@link SOURCE_PAGE_LIMIT}). Rule `system`. One read-only unit.
   */
  invitedAfter(
    context: CallContext,
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<readonly InvitedCustomer[], AccountSourceFailure>>;
}

export const CUSTOMERS_INVITED_FACADE = Symbol('CUSTOMERS_INVITED_FACADE');
