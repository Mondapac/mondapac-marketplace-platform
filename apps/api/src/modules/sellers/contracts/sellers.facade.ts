import type { CallContext, Id, Result, Temporal, TimeSpan } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { DraftingEligibility } from '../domain/drafting';
import type { AdminSellerName, SellerSummary } from '../domain/seller-summary';
import type {
  MapSellerListInput,
  SellerSuperListFailure,
  SellerSuperListPage,
} from '../application/use-cases/map-seller-list.use-case';
import type { ExportFile } from '../../../platform/list-export';
import type { OpenedSellerMapPostcode, SellerMapSellersAnswer } from '../domain/seller-map';
import type { StoreBreakAnswer, StoreScheduleAnswer } from '../domain/store-schedule-answer';
import type {
  PublishedStore,
  PublishedStoreCard,
  PublishedStoreDirectoryEntry,
} from '../domain/published-store';

/** At most this many ids per call of a bulk read (seller map); a caller with more asks again. */
export const MAX_BULK_SELLER_IDS = 5000;

/** At most this many sellers per call of {@link SellersFacade.sellingSpansOf}; more is refused whole. */
export const MAX_SELLING_SPANS_SELLERS = 200;

/** For each seller, when it could sell: ascending and apart, the last one open while it still can. */
export type SellingSpansMap = ReadonlyMap<Id<'Seller'>, readonly TimeSpan[]>;

/** One answer per distinct requested seller (ADR-0064 decision 8). */
export type StoreSchedulesMap = ReadonlyMap<Id<'Seller'>, StoreScheduleAnswer>;

/** One answer per distinct requested seller (seller map PR 3). */
export type StoreBreaksMap = ReadonlyMap<Id<'Seller'>, StoreBreakAnswer>;

export type { DraftingEligibility };

/** One answer per distinct requested seller (sellers design 7.2). */
export type SellingEligibilityMap = ReadonlyMap<
  Id<'Seller'>,
  {
    /** May sell now. The field to read. */
    readonly eligible: boolean;
    /**
     * May do business although it may be closed for buying: `eligible` without the conditions on its
     * tax registration (ADR-0073 decision 3.2). Only a reader on the checked-in list of
     * `test/contracts/seller-approved-readers.contract.spec.ts` uses it.
     */
    readonly approved: boolean;
  }
>;

/** How many sellers carry one business activity, and how many have it as their main one. */
export interface SellerActivityUsageOf {
  readonly sellerCount: number;
  readonly mainSellerCount: number;
}

/** What `moveSellersOffActivity` did. */
export interface SellerActivityMoveOf {
  readonly moved: number;
  readonly mainMoved: number;
}

export type SellerActivityUsageMap = ReadonlyMap<Id<'BusinessActivity'>, SellerActivityUsageOf>;

/**
 * What one seller carries (ADR-0040 decision 4): the main business activity, or null when none is
 * assigned, and every assigned activity with the main one first. An id of `catalog`'s activities,
 * which sellers does not check again; the caller asks catalog for the scope.
 */
export interface SellerBusinessActivitiesOf {
  readonly mainActivityId: Id<'BusinessActivity'> | null;
  readonly activityIds: readonly Id<'BusinessActivity'>[];
}

/** One answer per distinct requested seller. */
export type SellerBusinessActivitiesMap = ReadonlyMap<Id<'Seller'>, SellerBusinessActivitiesOf>;

/** One Offer review flag of a seller: on, and when an admin last changed it (null: never). */
export interface OfferReviewFlagOf {
  readonly on: boolean;
  readonly at: Temporal.Instant | null;
}

/** `offerReviewFlagsOf`: a seller's three Offer review flags (SEL-25, slice 4). */
export interface OfferReviewFlagsOf {
  readonly trustedFromStart: OfferReviewFlagOf;
  readonly fullReview: OfferReviewFlagOf;
  readonly reviewStop: OfferReviewFlagOf;
}

/** Every product type, or the listed type codes (SEL-12). */
export type AllowedProductTypesOf = 'all' | ReadonlySet<string>;

/** A request the facade refused before any read: a code and the fields, never their values. */
export interface SellersValidationFailed {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

/**
 * What `reviewerBusinessDetails` returns (sellers design 7.1): the approved revision's legal name,
 * trading name and addresses, in clear. Personal data: the caller shows it to the reviewer and
 * never logs, stores or forwards it.
 */
export interface ReviewerBusinessDetails {
  readonly sellerId: Id<'Seller'>;
  readonly revisionId: Id<'BusinessFileRevision'>;
  /** The business (legal) name. */
  readonly businessName: string;
  /** The store (trading) name. */
  readonly storeName: string;
  /** The address where the shop operates. */
  readonly operatingAddress: Readonly<Record<string, string>>;
  /** The registered address when the seller captured one that differs, else null. */
  readonly registeredAddress: Readonly<Record<string, string>> | null;
}

/**
 * What `carrierPickup` returns: where the real-time carrier collects a seller's parcel, from the
 * approved revision. PERSONAL DATA: shipping hands it to the carrier and never logs, stores or
 * forwards it anywhere else.
 */
export interface CarrierPickup {
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string;
  readonly phone: string;
  /** The operating address: the fields of the Market's `address.format`. */
  readonly operatingAddress: Readonly<Record<string, string>>;
}

/**
 * What `invoiceIdentity` returns: who a seller is on its invoices, from the approved revision.
 * PERSONAL DATA of a sole trader: ordering seals it into the invoice and never logs it.
 */
export interface InvoiceIdentity {
  readonly sellerId: Id<'Seller'>;
  readonly legalName: string;
  readonly storeName: string;
  /** The Market's business identifier the way people write it; null when the file has none. */
  readonly identifier: { readonly scheme: string; readonly number: string } | null;
}

/**
 * What `buyerPickupAddress` returns: where the buyer of a paid pickup order collects it, from the
 * approved revision. PERSONAL DATA (some sellers work from home): shown to that buyer only, never
 * logged, stored, cached, mailed or put in an event.
 */
export interface BuyerPickupAddress {
  readonly sellerId: Id<'Seller'>;
  /** The operating address: the fields of the Market's `address.format`. */
  readonly operatingAddress: Readonly<Record<string, string>>;
}

/** The seller is unknown here, or has no approved revision yet. Both answer alike. */
export interface SellerDetailsNotFound {
  readonly code: 'seller.details-not-found';
}

/** The read failed. There is no partial answer and nothing is cached; callers fail closed. */
export interface SellersUnavailable {
  readonly code: 'sellers.unavailable';
}

/** What `applySignupCultures` did: counts only. */
export interface SignupCulturesAttached {
  readonly approved: number;
  readonly requested: number;
  readonly unchanged: number;
}

/** The seller has no file yet (a signup step ran before the file was created); try again. */
export interface SellerFileNotFound {
  readonly code: 'file.not-found';
}

/**
 * The public facade of `sellers` (sellers design 7.1). Every method takes the caller's
 * `CallContext` first, unchanged, and is a thin call of one use case, so the gate runs (PF 6.4
 * row 2). Other modules inject {@link SELLERS_FACADE}; they never read sellers' tables.
 */
export interface SellersFacade {
  /**
   * Per distinct requested id, in the order of first occurrence: whether the seller has a file
   * (slice 1) and, for the `system` caller only, the draft's operating zone with `provisional:
   * true` (slice 2; Hassan L4; absent when none is set; the slug and the public store name join
   * in later slices). A request actor never gets the zone. An unknown
   * id and an id of another Market are byte-identical. At most 100 ids; a larger or malformed
   * call is refused whole. Two use cases behind this method: `anonymous` for a request actor,
   * `system` for the system actor. Not exposed over HTTP.
   */
  sellerSummaries(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<readonly SellerSummary[], AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * The name an admin panel shows for each seller (BUG-043 follow-up), per distinct requested id
   * in the order of first occurrence: the approved public store name and, for a seller that is not
   * approved yet, the store name of its file, flagged `approved: false`. Rule `permissions
   * [sellers.seller.view]`: any other caller gets `access.denied` (use `readAdminStoreNames`, which
   * falls back to `sellerSummaries`). An unknown id and an id of another Market are `storeName:
   * null`. At most 100 ids; a larger or malformed call is refused whole. Not exposed over HTTP.
   */
  adminSellerNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<readonly AdminSellerName[], AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * Every seller on the Market's seller map (ADR-0074 decision 6), unpaged, with its standing and
   * postcode, and the names of the service areas; `activityId` only marks who carries the activity.
   * For the totals `dashboard` works out. Needs `sellers.seller.view` and, checked by `identity`,
   * `identity.seller-access.view`. The caller never answers one seller's postcode without
   * `sellers.business-details.view` (decision 7) and never logs one. Not exposed over HTTP.
   */
  sellerMapSellers(
    context: CallContext,
    query: { readonly activityId: string | null },
  ): Promise<
    Result<SellerMapSellersAnswer, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * The sellers of one postcode, and one page of at most {@link SELLER_MAP_PAGE_SIZE} of them with
   * names (ADR-0074 decision 7): also needs `sellers.business-details.view`. Every answer writes one
   * audit row with the postcode and the number of names; when it cannot be written the answer is
   * `sellers.unavailable`. Not exposed over HTTP.
   */
  openSellerMapPostcode(
    context: CallContext,
    query: { readonly postcode: string; readonly activityId: string | null; readonly page: number },
  ): Promise<
    Result<OpenedSellerMapPostcode, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * One page of the admin Sellers list (its tab `all`), limited to `sellerIds`: the sellers the
   * filters of the seller map left, which `dashboard` works out (ADR-0074; seller map PR 4). `list` is
   * the body of `sellers/admin/sellers/list` as sent, checked here. Needs `sellers.seller.view` and
   * `identity.seller-access.view`; with a `postcode` also `sellers.business-details.view`, and one
   * audit row is then written in the unit that reads the names, before any is answered.
   */
  mapSellerList(
    context: CallContext,
    query: MapSellerListInput,
  ): Promise<Result<SellerSuperListPage, AccessDenied | SellerSuperListFailure>>;

  /** As {@link mapSellerList}, for the file of `sellers/admin/sellers/export`. */
  mapSellerExport(
    context: CallContext,
    query: MapSellerListInput,
  ): Promise<Result<ExportFile, AccessDenied | SellerSuperListFailure>>;

  /**
   * The sellers whose approved public store name contains `term` (2 to 80 characters after
   * trimming; case insensitive), at most 200, for a list that filters by store name. `capped` is
   * true when more matched. Only the store name the public sees: never a draft or the legal name.
   * A failed read is `sellers.unavailable`, never an empty answer. Not exposed over HTTP.
   */
  searchStoreNames(
    context: CallContext,
    term: string,
  ): Promise<
    Result<
      { readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean },
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;

  /**
   * `approvedStoreNames` (free delivery by seller): the approved public store name of every seller
   * of the Market, for an admin list of another module that is searched and sorted by store name.
   * Also stores that are approved but may not sell now, so any other actor than an admin is
   * `access.denied`; the caller checks its own permission first. More than
   * {@link MAX_BULK_SELLER_IDS} sellers, or a failed read, is `sellers.unavailable`: never a cut or
   * an empty list. Not exposed over HTTP.
   */
  approvedStoreNames(
    context: CallContext,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, string>, AccessDenied | SellersUnavailable>>;

  /**
   * The may-sell contract (sellers design 7.2): per distinct requested id, `eligible`. Yes only
   * when `identity` says `approved`, the seller has an approved revision in the context's Market,
   * that revision has an identifier when the Market's current rule requires one, its operating
   * zone is a known IANA zone, and no `identifier-claim-conflict` admin flag is open: that is
   * `approved`. In a Market that enforces the buying gate `eligible` also needs a settled tax
   * registration (ADR-0073 decision 3), so an approved seller can be closed for buying. Fails
   * closed: an unknown id, a missing record or any error is `eligible: false`, never cached, and
   * no reason leaves the facade. Callers treat any `ok: false` (`AccessDenied`,
   * `validation.failed`) and any missing key as not eligible; nothing is retried towards a yes.
   * For the system actor only, a failed read is `sellers.unavailable` rather than all "no", so an
   * event handler or job can retry (a request caller still gets "no").
   * At most 100 ids; a larger or malformed call is refused whole. Two use cases behind this
   * method, as for `sellerSummaries`. Not exposed over HTTP.
   * `only: 'approved'` is for a caller that needs no more than that field: neither the buying gate nor the Seller
   * terms are read, so they cannot fail the answer, and `eligible` is false for everyone.
   */
  sellingEligibility(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    only?: 'approved',
  ): Promise<
    Result<SellingEligibilityMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * The drafting contract (ADR-0071 decision 2): whether the ACTING seller may prepare its store
   * before approval. `approved`: every check of today applies, and the caller makes it. `drafting`:
   * `identity`, read live, says `pending`, the file has no approved revision and an onboarding
   * revision was once submitted, whatever its status now. `closed`: everything else (never
   * submitted, rejected, suspended, no seller) and any fault. While the Market's purge
   * is off, or `SELLER_DRAFTING_BEFORE_APPROVAL` is `off`, a waiting seller is `closed`. Never cached, never a
   * failure: `closed` does not say whether the state or a fault closed it, so an approved seller can
   * get it too, and the caller chooses its refusal with that in mind. It names no seller id: nobody can ask about another seller. It is NOT the may-sell
   * contract: only a use case of the second checked-in list
   * (`test/contracts/drafting-use-cases.json`) may read `drafting` as a yes.
   */
  draftingEligibility(context: CallContext): Promise<DraftingEligibility>;

  /**
   * The business activities the acting seller asked for at sign-up, the main one first; empty before
   * it chose (ADR-0071 decision 2, point 6). For the category picker while the seller drafts before
   * approval, and for nothing else: what a seller may submit and sell is `sellerBusinessActivities`.
   * The seller is the request actor's own; any other actor is `access.denied`. A read error is
   * `sellers.unavailable`. Not exposed over HTTP.
   */
  requestedBusinessActivities(
    context: CallContext,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], AccessDenied | SellersUnavailable>>;

  /**
   * `allowedProductTypesOf` (sellers design 7.1; SEL-12): `all`, or the set of type codes the
   * seller may sell. Until slice 14 the answer is `all` for every seller whose setting is on (all
   * of them; ADR-0031 decision 4a) and the empty set otherwise. An unknown seller, another
   * Market's seller or a read error is `sellers.unavailable`: the caller refuses and never reads
   * an error as allowed. Two use cases behind this method, as for `sellerSummaries`. Not exposed
   * over HTTP.
   */
  allowedProductTypesOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<AllowedProductTypesOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `sellerBusinessActivities` (ADR-0040 decision 4): per distinct requested seller (at most 100,
   * refused whole above), the main business activity and every assigned activity. Answered to the
   * `system` actor, and to a request actor only when it is that seller's own account asking for
   * its own seller id; any other request actor, or a list that names another seller, is
   * `access.denied` before any read. A seller with no activity, an unknown id and another Market's
   * seller are byte-identical (`mainActivityId: null`, no ids): a caller treats that as "may not
   * sell" (fail closed). A read error is `sellers.unavailable`. Two use cases behind this method,
   * as for `sellerSummaries`. Not exposed over HTTP.
   */
  sellerBusinessActivities(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<SellerBusinessActivitiesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `sellerBusinessActivitiesForReview` (business activities v2, phase 5): the same answer as
   * `sellerBusinessActivities` for one seller, to any caller (rule `anonymous`), for catalog's Offer
   * review, which checks `catalog.product.approve` first and needs the activities whose review
   * checklist the admin ticks on a seller's first Offer. Activity ids only. Not exposed over HTTP.
   */
  sellerBusinessActivitiesForReview(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<SellerBusinessActivitiesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `activityUsage` (business activities v2, phase 1): per distinct requested activity (at most
   * 200, refused whole above), how many sellers carry it and how many have it as their main one.
   * Answered to an admin holding `sellers.business-activity.view`; any other caller is
   * `access.denied`. Counts only, no seller is named. A read error is `sellers.unavailable`. Not
   * exposed over HTTP.
   */
  activityUsage(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<SellerActivityUsageMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `moveSellersOffActivity` (business activities v2, phase 1): takes every seller off an activity
   * that is being retired; sellers with it as their main one get `replacementActivityId` as main.
   * Writes each seller's change log and audit rows with `reason`. Answered to an admin holding
   * `sellers.business-activity.manage`; the caller has already checked the step-up code. The
   * replacement must be active; it is required when any seller has the activity as main
   * (`validation.failed`). Not exposed over HTTP.
   */
  moveSellersOffActivity(
    context: CallContext,
    input: {
      readonly fromActivityId: Id<'BusinessActivity'>;
      readonly replacementActivityId: Id<'BusinessActivity'> | null;
      readonly reason: string;
    },
  ): Promise<
    Result<SellerActivityMoveOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `blogAccessOf` (blog package 1): whether an admin has switched the seller's blog access on
   * (default off). An unknown seller, another Market's seller or a read error is
   * `sellers.unavailable`: the caller refuses and never reads an error as "on". Two use cases
   * behind this method, as for `sellerSummaries`. Not exposed over HTTP.
   */
  blogAccessOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `mayProposeCategories` (sellers design 7.1; SEL-26): whether an admin allowed the seller to
   * propose categories (default off). `catalog` asks it at every proposal command. An unknown
   * seller, another Market's seller or a read error is `sellers.unavailable`: the caller refuses
   * and never reads an error as allowed. Two use cases behind this method, as for
   * `sellerSummaries`. Not exposed over HTTP.
   */
  mayProposeCategories(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `aiAccessOf` (SEL-25; ADR-0019 decision 7): whether an admin switched AI on for the seller
   * (default off). `platform/ai` asks it before every AI use. An unknown seller, another Market's
   * seller or a read error is `sellers.unavailable`: the caller never reads an error as on, and
   * `platform/ai` callers treat any error as off (ADR-0019 R8). Two use cases behind this method,
   * as for `sellerSummaries`. Not exposed over HTTP.
   */
  aiAccessOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `offerReviewFlagsOf` (SEL-25; risk-based Offer approval slice 4, ADR-0051 decision 4): the
   * seller's Offer review flags, each `{ on, at }` with `at` the time an admin last changed it:
   * `trustedFromStart` (skips probation), `fullReview` (R6) and `reviewStop` (R0 for the seller).
   * catalog reads it at decision time (no event), as `platform/ai` reads `aiAccessOf`. Answered to
   * the `system` actor, an admin, and a seller's own account for its own id only; any other
   * request actor is `access.denied`. An unknown seller, another Market's seller or a read error
   * is `sellers.unavailable`: the caller fails closed (probation and full review). The flags
   * never reach a seller response. Two use cases behind this method. Not exposed over HTTP.
   */
  offerReviewFlagsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<OfferReviewFlagsOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `offerReviewStoppedSellerCount` (SEL-25; risk-based Offer approval slice 5): how many sellers
   * of the caller's Market have their Offer review stop on, for catalog's admin stop banner. A
   * count only. Answered to an admin holding `sellers.seller.view`; anyone else is
   * `access.denied`. A read error is `sellers.unavailable`.
   */
  offerReviewStoppedSellerCount(
    context: CallContext,
  ): Promise<Result<number, AccessDenied | SellersUnavailable>>;

  /**
   * `activeSinceOf` (promotions T1): the instant the seller's business file was first approved in
   * the context's Market, the clock of promotions' "a seller active for fewer than N days needs
   * approval" rule. A revision approved and later superseded still counts; a rejected or
   * withdrawn one never does. `null` when no revision was ever approved, and for an unknown seller
   * or another Market's seller, byte-identical. An instant only: no store field, no personal data,
   * no audit row. A read error is `sellers.unavailable`; the caller treats it and `null` as a new
   * seller (fail closed). Two use cases behind this method, as for `sellerSummaries`. Not exposed
   * over HTTP.
   */
  activeSinceOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<Temporal.Instant | null, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `handledAllergensOf` (diet and allergen plan, decision P2): the allergens each approved seller
   * handles on site, which catalog applies as "may contain" to the seller's own fresh products
   * (`effectiveMayContain`). Codes of the shared allergen list in its order; catalog keeps only
   * the codes the Market offers. A seller without an approved revision, an unknown id and an id
   * of another Market are absent, byte-identical. At most 100 ids. A read error is
   * `sellers.unavailable`: the caller fails closed and never reads it as "nothing handled". Two
   * use cases behind this method. Not exposed over HTTP.
   */
  handledAllergensOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, readonly string[]>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;

  /**
   * `phoneNotificationsOn` (Web Push, panel sound phase 2): which of these sellers have phone
   * notifications of their orders on: the platform's setting first (off: none), then the shop's own
   * switch (on unless turned off). notifications asks before it takes a phone and before every
   * send. Answered to the `system` actor, and to a member about their own seller only
   * (`access.denied` otherwise). A read error of the shops is `sellers.unavailable`: the caller
   * never reads it as on. At most 100 ids. Two use cases behind this method. Not exposed over HTTP.
   */
  phoneNotificationsOn(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlySet<Id<'Seller'>>, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * `publishedStoreSellerId` (storefront products package): the seller that holds `slug` as a
   * store address, or `null`. Yes only under the published-store rules of the public store page
   * (an approved revision, a `held` slug, and the may-sell contract says yes); an unknown,
   * malformed, retired or not-selling slug is `null`, byte-identical. A request actor only (rule
   * `anonymous`); ids only, never a store field. A fault is `sellers.unavailable`: the caller
   * fails closed. In-process only.
   */
  publishedStoreSellerId(
    context: CallContext,
    slug: string,
  ): Promise<Result<Id<'Seller'> | null, AccessDenied | SellersUnavailable>>;

  /**
   * `publishedStoreSlugs` (storefront slider): the held store address of each requested seller
   * (at most 100 ids), only under the published-store rules of the public store page (approved
   * revision, `held` slug, the may-sell contract says yes). A seller that is unknown, of another
   * Market, not approved or not selling is absent from the map, byte-identical. An `anonymous` /
   * `system` pair: a request actor reaches `sellers.published-store-slugs`, the system actor
   * (search's index sync) `sellers.published-store-slugs-system`, with the same answer. Ids and
   * slugs only. A fault is `sellers.unavailable`: the caller fails closed. In-process only.
   */
  publishedStoreSlugs(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, string>, AccessDenied | SellersUnavailable>>;

  /**
   * `publishedStoreCards` (a buyer's "My stores"): the store address, public name and current logo
   * ref of each requested seller (at most 100 ids), under the same published-store rules as
   * `publishedStoreSlugs`. A seller that is unknown, of another Market, not approved or not selling
   * is absent from the map, byte-identical. A request actor only (rule `anonymous`); public fields
   * only. A fault is `sellers.unavailable`: the caller fails closed. In-process only.
   */
  publishedStoreCards(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, PublishedStoreCard>, AccessDenied | SellersUnavailable>
  >;

  /**
   * `publishedStoreDirectory` (storefront sellers page filters, phase 1): every store of the
   * request Market that may sell now, under the rules of the public store list (an approved
   * revision, a `held` slug, the may-sell contract says yes), with the list's public fields and
   * logo ref, the instant of the first approval and the seller's business activity ids (main
   * first). At most 1000 stores; cached per Market for 30 seconds. A request actor only (rule
   * `anonymous`); public fields only (AC 25). A fault is `sellers.unavailable`: the caller fails
   * closed. In-process only.
   */
  publishedStoreDirectory(
    context: CallContext,
  ): Promise<Result<readonly PublishedStoreDirectoryEntry[], AccessDenied | SellersUnavailable>>;

  /**
   * `publishedStore` (buyer assistant): the public store page of `slug` (allow-listed fields only),
   * under the rules of the public store page: an approved revision, a `held` slug and the may-sell
   * contract says yes. An unknown, retired or not-selling slug is `sellers.store-not-found`,
   * byte-identical. A request actor only (rule `anonymous`); a fault is `sellers.unavailable`: the
   * caller fails closed. In-process only.
   */
  publishedStore(
    context: CallContext,
    slug: string,
  ): Promise<
    Result<
      PublishedStore,
      AccessDenied | SellersUnavailable | { readonly code: 'sellers.store-not-found' }
    >
  >;

  /**
   * `reviewerBusinessDetails` (sellers design 7.1; board 13 item 3): legal name, trading name and
   * the operating and registered addresses of the seller's **approved** revision, for a
   * certification reviewer. Rule `permissions [sellers.business-details.view]` (Hassan M4): a
   * caller without the key gets `access.denied`. Personal data: one `sellers.business-details.viewed`
   * audit row is written per read in the same unit, and a refused row means nothing is returned.
   * An unknown id, another Market's seller and a seller with no approved revision are
   * `seller.details-not-found`, byte-identical. Not exposed over HTTP.
   */
  reviewerBusinessDetails(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<
      ReviewerBusinessDetails,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  >;

  /**
   * `carrierPickup` (SHP-02/03): the store name, phone and operating address of the seller's
   * **approved** revision, for shipping to hand to the real-time carrier as the pickup of one
   * paid seller order. Rule `system`. Personal data: one
   * `sellers.pickup-details.read-for-carrier` audit row (with the seller order id) is written per
   * read, and a refused row means nothing is returned. An unknown id, another Market's seller and
   * a seller with no approved revision are `seller.details-not-found`. Not exposed over HTTP.
   */
  carrierPickup(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      CarrierPickup,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  >;

  /**
   * `payoutAccountReviewOpen` (lawyer's answer 8): whether the case of a seller without a payout
   * account is in review now and may hold its payouts. Commission-payouts asks before it places the
   * hold, because the event may be late. Rule `system`. Not exposed over HTTP.
   */
  payoutAccountReviewOpen(
    context: CallContext,
    request: { readonly sellerId: string; readonly caseId: string },
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `invoiceIdentity` (tax 3.1): the legal name, the store name and the business identifier of the
   * seller's **approved** revision, for the invoice of one paid seller order. Rule `system`. One
   * `sellers.business-identity.read-for-invoice` audit row (with the seller order id) per read, and a
   * refused row means nothing is returned. The refusals are those of `carrierPickup`. Not exposed
   * over HTTP.
   */
  invoiceIdentity(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      InvoiceIdentity,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  >;

  /**
   * `rebookCarrierPickup`: the same audited read as `carrierPickup`, for shipping's
   * `rebookCarrierDelivery` under the admin who asked "Book another courier". Rule `permissions
   * [ordering.order.delivery-rebook]`; the audit row names that admin. Not exposed over HTTP.
   */
  rebookCarrierPickup(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      CarrierPickup,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  >;

  /**
   * `buyerPickupAddress` (seller panel upgrade 0.2): the operating address of the seller's
   * **approved** revision, for the signed-in customer who collects a paid order there. The caller
   * must already have found `sellerOrderId` among that customer's own paid pickups: sellers knows
   * no orders and cannot check it. Rule `own-resources`, customers only. Personal data: one
   * `sellers.pickup-address.read-by-buyer` audit row is written per read, and a refused row means
   * nothing is returned. An unknown id, another Market's seller and a seller with no approved
   * revision are `seller.details-not-found`. Not exposed over HTTP.
   */
  buyerPickupAddress(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      BuyerPickupAddress,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  >;

  /**
   * `pickupPostcodes` (SHP-02/03): the postcode of each seller's **approved** operating address,
   * for shipping to quote the real-time carrier at checkout. A clear column copied at submission
   * (like the ServiceArea code): no decryption and no audit row. Rule `anonymous`, or `system`
   * under the system actor (shipping's pickup region for reporting, dashboards v2). A seller with
   * no approved revision, of another Market, or whose revision predates the column is absent from
   * the map. At most 100 ids. Not exposed over HTTP.
   */
  pickupPostcodes(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, string>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;

  /**
   * `operatingZones` (delivery models, package 4): the IANA operating zone of each seller's
   * **approved** revision, so shipping evaluates a same-day cut-off and a delivery window in the
   * seller's zone (ADR-0005). A clear column: no decryption and no audit row. Rule `anonymous`,
   * or `system` under the system actor (ordering's acceptance deadline at payment).
   * A seller with no approved revision, or of another Market, is absent from the map (the caller
   * falls back to the Market zone). At most 100 ids. Not exposed over HTTP.
   */
  operatingZones(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, string>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;

  /**
   * `storeSchedulesOf` (ADR-0064 decision 8): when each store is open, as a schedule the exported
   * functions read (`isStoreOpenAt`, `nextOpeningAt`, `addOpenMinutes`, `storeStateAt`). A store
   * without hours of its own carries the Market's week (`weekOf: 'market'`). Every distinct asked
   * id has an answer: a schedule, `unreadable` (a failure for that seller only, never "always
   * open") or `no-approved-seller`, alike for an unknown id and another Market's. The Market's
   * hours or the read itself failing is `sellers.unavailable` for the whole call. At most 100 ids;
   * a larger or malformed call is refused whole. Two use cases behind this method, as for
   * `sellerSummaries`. Not exposed over HTTP. A reader that keeps an answer keeps it until
   * `storeStateAt(...).changesAt` or for 60 seconds, whichever is shorter.
   */
  storeSchedulesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<StoreSchedulesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;

  /**
   * When each of up to {@link MAX_SELLING_SPANS_SELLERS} sellers could sell since `from`, for
   * promotions' was-price rule: approved (so not suspended), and the store neither paused nor closed
   * for days, by a closing or by a special day without an opening. A busy store sells, and so does one
   * that is outside the opening hours of a normal day. While the Market's switch of store hours is off,
   * pauses and closed days count for nothing, as for orders. A seller that is not known here (never
   * approved, another Market's, an unknown zone, or more than 200 breaks since `from`) is absent: the
   * caller treats it as "not known". A failed read is `sellers.unavailable` for the whole call. Two use
   * cases behind this method, as for `sellerSummaries`. Not exposed over HTTP, and never shown to a
   * buyer: a gap can be a suspension.
   */
  sellingSpansOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<Result<SellingSpansMap, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `storeBreaksOf` (seller map PR 3): which stores are paused or closed for days now, for up to
   * {@link MAX_BULK_SELLER_IDS} sellers, for the admin reports composed in `dashboard`. Every
   * distinct asked id has an answer; a store that is only outside its opening hours is on no break,
   * and `none` does not say that the seller may sell. A zone the server does not know makes a store
   * `unreadable` only when it has a status to place in time. While the Market's switch of store hours is off, no
   * order looks at a status and every approved store answers `none`. Rule `permissions
   * [sellers.seller.view]`: a caller without the key gets `access.denied`. A larger or malformed
   * call is refused whole; a failed read is `sellers.unavailable` for the whole call. Not exposed
   * over HTTP. For the hours themselves use `storeSchedulesOf`: the functions that walk a
   * schedule take milliseconds each, too slow for thousands of stores.
   */
  storeBreaksOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<StoreBreaksMap, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `applySignupCultures` (multi-culture package 2; ADR-0048): attaches a new seller to the
   * cultures it chose at signup. `cultures` is nothing or `universal` (every ACTIVE culture of the
   * Market) or a list of culture codes (1 to 20, each an ACTIVE culture; an empty list, an unknown
   * or an inactive code is `validation.failed` with `cultures.N`). A culture with no required
   * certification type is approved at once (audited); one with a required type is requested and
   * only a reviewer approves it, with the seller's valid certificate. A membership the seller
   * already has is left as it is. Rule `system`. Not exposed over HTTP.
   */
  applySignupCultures(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly cultures?: unknown },
  ): Promise<
    Result<
      SignupCulturesAttached,
      AccessDenied | SellersValidationFailed | SellerFileNotFound | SellersUnavailable
    >
  >;

  /**
   * `cultureHasApprovedMembers` (ADR-0048): whether any seller is approved in the culture. Catalog
   * asks before it changes the culture's required certification type, and refuses on any doubt.
   * Rule `anonymous`; in process only.
   */
  cultureHasApprovedMembers(
    context: CallContext,
    cultureId: Id<'Culture'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>>;

  /**
   * `approvedCulturesOfSellers` (multi-culture package 3a; ADR-0047 decision 5): per requested
   * seller (at most 100 distinct ids, else `validation.failed`), the ids of the cultures it is
   * `approved` in. A seller with none, an unknown id and another Market's id are absent, alike.
   * Catalog's visibility rule reads it; a failed read is `sellers.unavailable` and the caller
   * treats the Offers as visible nowhere. Two use cases: `anonymous` for request actors, `system`
   * for handlers and jobs. In process only.
   */
  approvedCulturesOfSellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, readonly Id<'Culture'>[]>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;
}

/** Nest token of the {@link SellersFacade}, provided and exported by `SellersModule`. */
export const SELLERS_FACADE = Symbol('SELLERS_FACADE');
