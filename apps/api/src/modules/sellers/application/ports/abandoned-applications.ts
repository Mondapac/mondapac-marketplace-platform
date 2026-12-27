import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AccessState } from '../../domain/seller-status';

/** Why an application was purged: never finished, or finally rejected. */
export const PURGE_REASONS = ['unfinished', 'rejected'] as const;
export type PurgeReason = (typeof PURGE_REASONS)[number];

/** Calendar months a Market keeps an application of each kind after its last work. */
export type ApplicationRetention = Readonly<Record<PurgeReason, number>> & {
  /** GST evidence is on legal hold, or that cannot be read: an application with evidence files stays. */
  readonly evidenceHeld: boolean;
};

export interface ApplicationRetentionPolicy {
  /** Null: purge nothing. In a unit of its own; asked again before every purge. */
  retentionOf(context: CallContext): Promise<ApplicationRetention | null>;
}

/** A file that may be purged, as the selection read it. */
export interface AbandonedApplication {
  readonly sellerId: Id<'Seller'>;
  /** The version the deleting unit claims. */
  readonly version: number;
  readonly lastChangedAt: Temporal.Instant;
  /** The last work on anything `sellers` holds: the file, hours, pictures, profile, activities, cultures. */
  readonly lastWorkAt: Temporal.Instant;
}

/** By what a selection or a purge goes. */
export interface PurgeMoment {
  /** The last work must lie before it. */
  readonly before: Temporal.Instant;
  readonly now: Temporal.Instant;
  readonly evidenceHeld: boolean;
}

/** What one purge removed: objects to delete once the unit has committed. */
export interface PurgedApplication {
  /** The version of the file when it was deleted: the version of its last event. */
  readonly version: number;
  readonly imageKeys: readonly string[];
  readonly evidenceKeys: readonly string[];
}

/**
 * The store of the purge of applications that were never approved (sellers design 8.4; data design
 * 10). Every method runs in the open unit of the use case.
 */
export interface AbandonedApplicationStore {
  /**
   * Files with no approved revision, no decision in flight, no pending revision and nothing an admin
   * recorded about them, and no evidence file while `at.evidenceHeld`, last changed before `at.before`; oldest first, after the place of `after`.
   */
  page(
    market: MarketContext,
    at: PurgeMoment,
    after: Pick<AbandonedApplication, 'sellerId' | 'lastChangedAt'> | null,
    limit: number,
  ): Promise<readonly AbandonedApplication[]>;

  /**
   * Claims the file at the version it was read with, checks everything of {@link page} and the last
   * work again under that lock, writes the lasting mark and deletes every row `sellers` holds of the
   * seller. Null, with nothing kept from the attempt once the caller rolls back, when the file
   * changed, was sent or was worked on since: the seller wins.
   */
  purge(
    market: MarketContext,
    application: AbandonedApplication,
    reason: PurgeReason,
    at: PurgeMoment,
  ): Promise<PurgedApplication | null>;

  /** Whether the seller was purged in this Market. */
  isPurged(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;

  /** Records that `identity` erased the seller's access; the first time stands. */
  markAccessErased(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Sellers purged before `before` whose access `identity` has still not erased. */
  countAccessNotErased(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

/** What other modules know of the drafts of a seller that was never approved. */
export interface DraftWork {
  readonly lastWorkAt: Temporal.Instant | null;
  /** Something of the seller was sent, sold or published: it is not a mere draft. */
  readonly beyondDraft: boolean;
}

/**
 * The work on product drafts, prices and certificates, from `catalog`, `pricing` and `certification` (ADR-0071: work on a
 * draft is activity). At most 100 sellers; one with nothing is absent. Throws when a module cannot
 * answer: nobody is purged on a guess.
 */
export interface SellerDraftWork {
  workOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DraftWork>>;
}

/** What `identity` says of a seller the purge looks at. */
export interface SellerStanding {
  readonly state: AccessState;
  /** The last change of its state (a rejection, a new application), a member that joined, an invitation. */
  readonly lastActivityAt: Temporal.Instant;
}

export interface SellerStandingReader {
  /** At most 100 sellers; an unknown one is absent. Throws on a fault: nobody is purged on a guess. */
  standingsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerStanding>>;
}

/** `identity`'s erasure of a seller that was never approved (R-9; ADR-0022). */
export interface SellerAccessEraser {
  /** The accounts of the seller's members; none once they are erased. Throws on a fault. */
  accountsOf(context: CallContext, sellerId: Id<'Seller'>): Promise<readonly Id<'Account'>[]>;

  /** `done` also when it was erased before or `identity` does not know the seller. Throws on a fault. */
  erase(context: CallContext, sellerId: Id<'Seller'>): Promise<'done' | 'not-erasable'>;
}

export const APPLICATION_RETENTION_POLICY = Symbol('APPLICATION_RETENTION_POLICY');
export const ABANDONED_APPLICATION_STORE = Symbol('ABANDONED_APPLICATION_STORE');
export const SELLER_DRAFT_WORK = Symbol('SELLER_DRAFT_WORK');
export const SELLER_STANDING_READER = Symbol('SELLER_STANDING_READER');
export const SELLER_ACCESS_ERASER = Symbol('SELLER_ACCESS_ERASER');
