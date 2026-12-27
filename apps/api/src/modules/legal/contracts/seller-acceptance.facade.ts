import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { SellerDocument } from '../domain/seller-documents';

/** One recorded acceptance of one version of one document. */
export interface SellerAcceptance {
  readonly id: Id<'SellerAcceptance'>;
  readonly versionNo: number;
  readonly acceptedAt: Temporal.Instant;
  /** The member who accepted for the seller. */
  readonly acceptedBy: Id<'Account'>;
}

/** What a seller is asked to accept now. */
export interface CurrentSellerDocuments {
  /** The published Seller terms; the page shows the text. */
  readonly sellerTerms: { readonly versionNo: number; readonly publishedAt: Temporal.Instant };
  readonly licenceStatement: { readonly versionNo: number; readonly text: string };
}

/**
 * The Seller terms are not published, cannot be read now, or their text changed without a new
 * version: nothing can be accepted.
 */
export type TermsUnavailable = { readonly code: 'terms.unavailable' };

export type AcceptSellerDocumentsFailure =
  | AccessDenied
  | TermsUnavailable
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The version the seller was shown is not the current one; nothing was recorded. */
  | {
      readonly code: 'terms.outdated';
      readonly document: SellerDocument;
      readonly currentVersionNo: number;
    };

/** The versions the seller was shown and ticked. A hash or a text is never taken from a caller. */
export interface AcceptedVersions {
  readonly sellerTerms: unknown;
  readonly licenceStatement: unknown;
}

export interface SellerAcceptances {
  readonly sellerTerms: SellerAcceptance;
  readonly licenceStatement: SellerAcceptance;
}

/**
 * The acceptance of the Seller terms and the licence statement (VER-11). In-process only. Each
 * method runs its own unit of work, so a caller calls it outside its own (ADR-0004 decision 5).
 */
export interface SellerAcceptanceFacade {
  /**
   * What the seller is asked to accept now. Rule `permissions [legal.seller-terms.accept]`
   * (protected: the Seller Owner only), allowed to a seller who is not approved yet.
   */
  currentSellerDocuments(
    context: CallContext,
  ): Promise<Result<CurrentSellerDocuments, AccessDenied | TermsUnavailable>>;

  /**
   * Records both acceptances for the caller's seller, or neither. Seller and member are the
   * session's. The first acceptance of a version stands: a repeat answers it. An acceptance
   * stands by itself: it stays when the submission that follows is refused. Same rule.
   */
  acceptSellerDocuments(
    context: CallContext,
    shown: AcceptedVersions,
  ): Promise<Result<SellerAcceptances, AcceptSellerDocumentsFailure>>;

  /**
   * An approved seller accepts a new version of the Seller terms, and only them: nothing else is on
   * show then. The first acceptance of a version stands. Rule `permissions
   * [legal.seller-terms.accept]` (the Seller Owner only).
   */
  acceptSellerTerms(
    context: CallContext,
    shown: Pick<AcceptedVersions, 'sellerTerms'>,
  ): Promise<Result<SellerAcceptance, AcceptSellerDocumentsFailure>>;

  /**
   * The version of the Seller terms that is published now, and which of these sellers (at most 100)
   * accepted it; null: none is published. `terms.unavailable` when it cannot be read, never taken as
   * "none" or "nobody". Rule `system`.
   */
  sellerTermsAcceptedBy(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      { readonly versionNo: number; readonly accepted: ReadonlySet<Id<'Seller'>> } | null,
      AccessDenied | TermsUnavailable
    >
  >;

  /**
   * The acceptances a submitted revision names, by the ids `acceptSellerDocuments` answered; null:
   * no such acceptance of this seller. By id and not by time: another tab may have accepted a
   * newer version before that revision was stored. Rule `permissions [legal.seller-acceptance.view]`,
   * for the admin's page of the seller.
   */
  sellerAcceptanceOf(
    context: CallContext,
    input: { readonly sellerId: Id<'Seller'>; readonly ids: readonly Id<'SellerAcceptance'>[] },
  ): Promise<
    Result<
      {
        readonly sellerTerms: SellerAcceptance | null;
        readonly licenceStatement: SellerAcceptance | null;
      },
      AccessDenied
    >
  >;

  /**
   * Deletes everything the seller accepted, for good: the purge of an application that was never
   * approved (seller sign-up PR 0.6b). Rule `system`. `legal` cannot check that and its own mark
   * follows the call: the real control is that `sellers` asks only for a seller with its purge mark. Safe to repeat: then 0.
   */
  eraseSellerAcceptances(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<{ readonly erased: number }, AccessDenied>>;
}

export const SELLER_ACCEPTANCE_FACADE = Symbol('SELLER_ACCEPTANCE_FACADE');
