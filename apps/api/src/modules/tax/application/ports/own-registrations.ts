import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  OwnPeriod,
  OwnRegistrationContent,
  OwnRegistrationStatus,
} from '../../domain/own-registration';

export interface OwnRegistrationRecord extends OwnRegistrationContent {
  readonly id: Id<'TaxOwnRegistration'>;
  readonly status: OwnRegistrationStatus;
  readonly version: number;
  /** The paid orders of the time it changes, counted when it was prepared. */
  readonly ordersAffected: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly recordedAt: Temporal.Instant | null;
  readonly recordedBy: Id<'Account'> | null;
  readonly recordReason: string | null;
  readonly endedAt: Temporal.Instant | null;
  readonly endedBy: Id<'Account'> | null;
  readonly withdrawReason: string | null;
}

/** One write of a stored period: the row, who and when. */
export interface OwnRegistrationStamp {
  readonly id: Id<'TaxOwnRegistration'>;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** The stored periods; every method runs in the open unit. A write on a changed row throws stale. */
export interface OwnRegistrationRepository {
  /** The recorded period in force at the instant; null: the status is unknown. */
  inForceAt(market: MarketContext, instant: Temporal.Instant): Promise<OwnPeriod | null>;
  /** The recorded periods and the draft, of which there is at most one. */
  current(market: MarketContext): Promise<readonly OwnRegistrationRecord[]>;
  /** The replaced and withdrawn ones, newest first. */
  ended(market: MarketContext, limit: number): Promise<readonly OwnRegistrationRecord[]>;
  find(market: MarketContext, id: Id<'TaxOwnRegistration'>): Promise<OwnRegistrationRecord | null>;
  insertDraft(
    market: MarketContext,
    draft: OwnRegistrationContent & OwnRegistrationStamp & { readonly ordersAffected: number },
  ): Promise<void>;
  removeDraft(market: MarketContext, id: Id<'TaxOwnRegistration'>): Promise<void>;
  record(
    market: MarketContext,
    change: OwnRegistrationStamp & { readonly reason: string },
  ): Promise<void>;
  /** Ends a recorded period: withdrawn with a reason, or replaced (a null reason). */
  end(
    market: MarketContext,
    change: OwnRegistrationStamp & { readonly reason: string | null },
  ): Promise<void>;
}

export const OWN_REGISTRATION_REPOSITORY = Symbol('TAX_OWN_REGISTRATION_REPOSITORY');
