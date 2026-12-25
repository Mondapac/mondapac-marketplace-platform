import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** `unknown`: a shop is not approved, or its approved file carries no business identifier. */
export type BusinessMatch = 'same' | 'different' | 'unknown';

export type BusinessMatchFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'sellers.unavailable' };

/**
 * Whether two shops are the same business (marketing plan PR 3.5, R16): their business identifiers
 * (the ABN in Australia) are compared here and only the answer leaves the module.
 */
export interface SellersBusinessMatchFacade {
  /** Rule `system`. Never inside a unit. */
  sameBusiness(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<Result<BusinessMatch, BusinessMatchFailure>>;

  /**
   * Whether the approved files of two shops name the same phone, contact email or address, a sign
   * that one person owns both (PR 3.6). `unknown`: a file is missing or cannot be opened. Rule
   * `system`. Never inside a unit.
   */
  sameOwner(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<Result<BusinessMatch, BusinessMatchFailure>>;
}

/** Nest token of the {@link SellersBusinessMatchFacade}, exported by `SellersModule`. */
export const SELLERS_BUSINESS_MATCH_FACADE = Symbol('SELLERS_BUSINESS_MATCH_FACADE');
