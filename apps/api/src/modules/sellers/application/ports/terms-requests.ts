import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerAcceptanceFacade } from '../../../legal';
import type { TermsAcceptanceRule, TermsRequest } from '../../domain/terms-request';

/** The rule `seller-terms-acceptance` in force now. Asked outside any unit. */
export interface TermsAcceptancePolicy {
  /** A Market without the rule asks nobody. Throws when it cannot be read. */
  rule(context: CallContext): Promise<TermsAcceptanceRule>;
}

/** What the last request of a seller became. */
export interface TermsRequestRecord extends TermsRequest {
  readonly acceptedAt: Temporal.Instant | null;
  readonly closedAt: Temporal.Instant | null;
}

/** `sellers.terms_requests`. Every method runs in the open unit, scoped by the Market. */
export interface TermsRequestRepository {
  /** The open request of each seller; a seller without one is absent. At most 100 ids. */
  openOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, TermsRequest>>;
  /** The newest request of a seller, open or not. */
  latestOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<TermsRequestRecord | null>;
  /** False: the seller has an open one already. */
  add(market: MarketContext, request: TermsRequest): Promise<boolean>;
  /** Writes `next` over the version before it; false when it is not open any more, or changed. */
  change(market: MarketContext, next: TermsRequest): Promise<boolean>;
  /** Ends an open request in the version given; false as `change`. */
  end(
    market: MarketContext,
    request: Pick<TermsRequest, 'id' | 'sellerId' | 'version'>,
    how: 'accepted' | 'closed',
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** Marks the seller's open request for `versionNo`, or an older one, as accepted. */
  acceptedUpTo(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    versionNo: number,
    at: Temporal.Instant,
  ): Promise<void>;
  /** The mail that asks went out; the first time counts. Nothing when the request has ended. */
  told(
    market: MarketContext,
    request: Pick<TermsRequest, 'id' | 'sellerId'>,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Closes at most `limit` open requests of the Market; answers how many. */
  closeOpen(market: MarketContext, limit: number, at: Temporal.Instant): Promise<number>;
}

/** What `legal` knows of the Seller terms and who accepted them. Each call runs its own unit. */
export type SellerTermsRecords = Pick<
  SellerAcceptanceFacade,
  'sellerTermsAcceptedBy' | 'acceptSellerTerms'
>;

export const TERMS_ACCEPTANCE_POLICY = Symbol('TERMS_ACCEPTANCE_POLICY');
export const TERMS_REQUEST_REPOSITORY = Symbol('TERMS_REQUEST_REPOSITORY');
