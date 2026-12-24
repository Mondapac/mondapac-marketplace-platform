import type { ValueIssue } from '../domain/entitlements';

/** Every way a memberships use case refuses. */
export type MembershipsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly ValueIssue[] }
  /** No such seller in the Market, or no such override. */
  | { readonly code: 'memberships.not-found' }
  /** Another admin changed it first; the page reloads. */
  | { readonly code: 'memberships.conflict' }
  /** The seller already has an open override of the key: end it first. */
  | { readonly code: 'memberships.override-open' }
  /** The override has already ended (early or at its end date). */
  | { readonly code: 'memberships.override-ended' }
  /** The buyer is on no plan of a club: every club is off, or none is for them. */
  | { readonly code: 'memberships.club-closed' }
  /** What the answer needs could not be read; nothing was written. */
  | { readonly code: 'memberships.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };
