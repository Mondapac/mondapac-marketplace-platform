import type { ValueIssue } from '../domain/entitlements';
import type { PublishConflict } from '../domain/evaluation/publish-conflicts';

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
  /**
   * The buyer is on no plan of a club: every club is off, or none is for them, or it is
   * paused for them.
   */
  | { readonly code: 'memberships.club-closed' }
  /** The admin's grants of the day are used up and the Market has nobody to review more. */
  | {
      readonly code: 'memberships.grant-limit';
      readonly limit: number;
      readonly used: number;
    }
  /** The bulk move was undone already. */
  | { readonly code: 'memberships.move-undone' }
  /** More rows or members than one request may hold. */
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  /** The plans do not fit together, or hold a piece that does not work yet: nothing was written. */
  | {
      readonly code: 'memberships.plan-conflicts';
      readonly conflicts: readonly PublishConflict[];
    }
  /** A version of the plan waits for its start: cancel that schedule first. */
  | { readonly code: 'memberships.schedule-open' }
  /** What the answer needs could not be read; nothing was written. */
  | { readonly code: 'memberships.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };
