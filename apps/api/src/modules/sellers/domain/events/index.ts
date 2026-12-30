import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * The file of a seller exists (sellers design 7.4; slice 1): created from
 * `identity.seller-registered.v1`, or by the deploy-time backfill. Ids only: no name, no
 * address, no state (sellers design 8.3; platform persistence design 5.3).
 */
export const SellerFileCreated = defineEvent({
  type: 'sellers.seller-file-created.v1',
  aggregateType: 'seller-file',
  payload: { sellerId: eventField.id() },
});

/**
 * A tax registration period was recorded or cancelled (sellers design 7.4; slice 3). The seller id
 * only: `tax` reads the period through `taxProfileOf` (Hassan L1), so no answer, date or number
 * travels in the event.
 */
export const TaxRegistrationRecorded = defineEvent({
  type: 'sellers.tax-registration-recorded.v1',
  aggregateType: 'seller-tax-profile',
  payload: { sellerId: eventField.id() },
});

/**
 * A seller's business file was submitted for review (sellers design 7.4; slice 5b). Ids and
 * enums only: no store name, no identifier, no address. `resubmission` is true when the file
 * had an earlier revision (a withdrawn one, or later a rejected one), so a consumer can tell a
 * new application from another try. Its own handler (`sellers.after-submission`) tells the
 * reviewers.
 */
export const BusinessFileSubmitted = defineEvent({
  type: 'sellers.business-file-submitted.v1',
  aggregateType: 'seller-file',
  payload: {
    sellerId: eventField.id(),
    revisionId: eventField.id(),
    kind: eventField.enumOf(['onboarding', 'identity-change'] as const),
    authorKind: eventField.enumOf(['seller', 'admin'] as const),
    resubmission: eventField.boolean(),
  },
});

/**
 * A pending revision was withdrawn (sellers design 7.4; slice 5b): the seller edited the draft,
 * or cancelled the submission. Ids and enums only. No consumer yet.
 */
export const BusinessFileWithdrawn = defineEvent({
  type: 'sellers.business-file-withdrawn.v1',
  aggregateType: 'seller-file',
  payload: {
    sellerId: eventField.id(),
    revisionId: eventField.id(),
    cause: eventField.enumOf(['edited', 'cancelled', 'reapply-refused'] as const),
    byKind: eventField.enumOf(['seller', 'admin'] as const),
  },
});

/**
 * A reviewer asked for changes on a submitted application (ADR-0071 decision 1): the revision is
 * final and the seller's access state did not move. Ids only: not the parts, the reasons or the
 * texts. Consumer: sellers' own mail to the Seller Owner.
 */
export const BusinessFileChangesRequested = defineEvent({
  type: 'sellers.business-file-changes-requested.v1',
  aggregateType: 'seller-file',
  payload: {
    sellerId: eventField.id(),
    revisionId: eventField.id(),
  },
});

/**
 * A store's public profile texts were saved and published (sellers design 7.4, 3.7; slice 12 part
 * 2). Ids only: no text, no hash. The aggregate id is the store profile's own, derived from the
 * seller id (`derivedId`, a version 7 layout id) and its version the revision number, so a consumer can
 * order a store's events (ADR-0006 decision 3). It is not the seller id: the outbox key (aggregate
 * id, version) is unique and the seller id's versions belong to the business file's events. No
 * consumer yet (the storefront reads the pointer in clear on every call). A seller that waits for
 * its approval raises it too (ADR-0071 decision 2): a consumer asks the may-sell contract before it
 * shows, translates or passes on anything.
 */
export const StoreProfilePublished = defineEvent({
  type: 'sellers.store-profile-published.v1',
  aggregateType: 'store-profile',
  payload: { sellerId: eventField.id(), revisionId: eventField.id() },
});

/**
 * An admin switched AI on for a seller (SEL-25; Hassan L4 on PR 860). Raised only when the switch
 * turns ON, never on off or on a repeat. Ids only: no address, no name. The aggregate id is derived
 * from the seller id and its version is the version of the seller's admin settings row. Consumer:
 * sellers (`sellers.ai-access-notice`, the mail that tells the seller).
 */
export const SellerAiAccessEnabled = defineEvent({
  type: 'sellers.ai-access-enabled.v1',
  aggregateType: 'seller-ai-access',
  payload: { sellerId: eventField.id() },
});

/**
 * An admin switched a seller's blog access on or off (blog package 1). `unpublishLive` asks the
 * blog to take the seller's live posts off the site (only with `enabled: false`). Ids and flags
 * only. The aggregate id is derived from the seller id and its version is the version of the
 * seller's admin settings row, so the events of one seller are ordered and never collide with the
 * business file's. Consumer: blog (unpublish).
 */
export const SellerBlogAccessChanged = defineEvent({
  type: 'sellers.blog-access-changed.v1',
  aggregateType: 'seller-blog-access',
  payload: {
    sellerId: eventField.id(),
    enabled: eventField.boolean(),
    unpublishLive: eventField.boolean(),
  },
});

/**
 * An admin allowed a seller to propose categories (SEL-26; sellers design 7.4). The seller id
 * only. The aggregate id is derived from the seller id (`seller-admin-settings`) and its version
 * is the version of the seller's admin settings row, so the events of one seller are ordered and
 * never collide with the business file's. No consumer yet: `catalog` asks
 * `mayProposeCategories` at every command.
 */
export const SellerCategoryProposalsGranted = defineEvent({
  type: 'sellers.category-proposals-granted.v1',
  aggregateType: 'seller-admin-settings',
  payload: { sellerId: eventField.id() },
});

/**
 * An admin took away a seller's permission to propose categories (SEL-26; sellers design 7.4).
 * The seller id only; aggregate as {@link SellerCategoryProposalsGranted}. Consumer: `catalog`
 * (its pending proposals of the seller become `cancelled`, reason `permission-revoked`; CAT-51).
 */
export const SellerCategoryProposalsRevoked = defineEvent({
  type: 'sellers.category-proposals-revoked.v1',
  aggregateType: 'seller-admin-settings',
  payload: { sellerId: eventField.id() },
});

/**
 * A seller's membership of a culture changed status: asked for, approved, rejected, or asked for
 * again after a rejection (multi-culture package 2; ADR-0047 decisions 3 and 8). Ids and the new
 * status only: no reason, no code, no name. The aggregate id is derived from the seller and the
 * culture and its version is the membership's own, so the events of one membership are ordered
 * (ADR-0006 decision 3). Consumer in package 3: search, to re-index the seller's Offers.
 */
export const SellerCultureStatusChanged = defineEvent({
  type: 'sellers.seller-culture-status-changed.v1',
  aggregateType: 'seller-culture',
  payload: {
    sellerId: eventField.id(),
    cultureId: eventField.id(),
    status: eventField.enumOf(['requested', 'approved', 'rejected'] as const),
  },
});

/**
 * An admin closed a seller's business activity change request (business activities v2 phase 3):
 * approved (the seller now carries the requested set) or turned down. Ids and the outcome only;
 * its handler mails the seller. A withdrawal by the seller raises no event.
 */
export const SellerActivityChangeRequestDecided = defineEvent({
  type: 'sellers.activity-change-request-decided.v1',
  aggregateType: 'seller-activity-change-request',
  payload: {
    requestId: eventField.id(),
    sellerId: eventField.id(),
    outcome: eventField.enumOf(['approved', 'turned-down'] as const),
  },
});

/**
 * A seller changed the allergens handled on site (diet and allergen plan, decision P2), which
 * catalog applies as "may contain" to the seller's Offers handled on site. The seller id only: a
 * consumer reads the list through the facade. Its own aggregate id at version 1 (the store
 * profile's version belongs to its published texts). Consumer: search, to re-index the seller's
 * Offers so their allergen facets follow (DA2 part 3).
 */
export const HandledAllergensChangedEvent = defineEvent({
  type: 'sellers.handled-allergens-changed.v1',
  aggregateType: 'handled-allergens',
  payload: { sellerId: eventField.id() },
});

/**
 * An approved seller was closed for buying by the state of its tax registration, or opened again
 * (ADR-0073 decision 3.6; tax section PR 0.6). The seller id only, never the reason: a consumer asks
 * the may-sell contract. Its own aggregate id at version 1, because the outbox key has no aggregate
 * type. Consumer: search, to sync the seller's Offers.
 */
export const SellerBuyingGateChanged = defineEvent({
  type: 'sellers.buying-gate-changed.v1',
  aggregateType: 'seller-buying-gate',
  payload: { sellerId: eventField.id() },
});

/**
 * A seller is to be told about a new version of the Seller terms: that it is asked to accept it, that
 * its days are nearly over, or that its sales have stopped (lawyer's answer 10). Ids only: the handler
 * reads the request again. The aggregate is the request and its version. Consumer: sellers (the mail).
 */
export const SellerTermsNoticeDue = defineEvent({
  type: 'sellers.terms-notice-due.v1',
  aggregateType: 'seller-terms-request',
  payload: {
    requestId: eventField.id(),
    sellerId: eventField.id(),
    notice: eventField.enumOf(['asked', 'reminder', 'stopped'] as const),
  },
});

/**
 * A seller with paid orders and no payout account is to be told something: until when to finish it, that
 * the day comes near, that its new sales have stopped, or that a person reviews its case (lawyer's answer
 * 8). Ids only: the handlers read the case again. The aggregate is the case and its version. Consumers:
 * sellers (the mail) and commission-payouts (`review`: the hold a person releases).
 */
export const SellerPayoutAccountNoticeDue = defineEvent({
  type: 'sellers.payout-account-notice-due.v1',
  aggregateType: 'seller-payout-account-case',
  payload: {
    caseId: eventField.id(),
    sellerId: eventField.id(),
    notice: eventField.enumOf(['asked', 'reminder', 'stopped', 'review'] as const),
  },
});

/**
 * A check of the business register opened a difference with the tax answer of an approved seller
 * (ADR-0073 decisions 3.3 and 3.8; tax section PR 1.2). The seller id only: neither answer is in it. Its
 * own aggregate id at version 1. Consumer: `sellers` itself, for the mail to the seller.
 */
export const TaxRegistrationDiffers = defineEvent({
  type: 'sellers.tax-registration-differs.v1',
  aggregateType: 'tax-registration-difference',
  payload: { sellerId: eventField.id() },
});

/**
 * The application of a seller that was never approved was purged (sellers design 8.4; seller sign-up
 * PR 0.6b): the file and everything `sellers` held of it is gone for good. Whoever holds a draft, a
 * price, an acceptance or an account of this seller deletes it now. The seller id only.
 */
export const SellerFilePurged = defineEvent({
  type: 'sellers.seller-file-purged.v1',
  aggregateType: 'seller-file',
  payload: { sellerId: eventField.id() },
});

/**
 * Somebody asked to be told when Mondapac takes sellers at their postcode (seller sign-up journey PR
 * 1.4). The id of the entry only, never the address or the postcode. Its own handler mails the address
 * to confirm it.
 */
export const AreaWaitingRequested = defineEvent({
  type: 'sellers.area-waiting-requested.v1',
  aggregateType: 'area-waiting-entry',
  payload: { entryId: eventField.id() },
});

/**
 * One more reminder of an unfinished application was counted (seller sign-up journey PR 4.1). It
 * says whether the job or an admin counted it: the job's are not mailed once the switch is off. The
 * handler reads the application again before it mails. The aggregate id is derived from the
 * seller id and its version is the number of the reminder. Consumer: sellers (the mail).
 */
export const ApplicationReminderDue = defineEvent({
  type: 'sellers.application-reminder-due.v1',
  aggregateType: 'seller-application-reminders',
  payload: { sellerId: eventField.id(), automatic: eventField.boolean() },
});

/**
 * Every event sellers publishes, declared with `defineEvent` and registered with the event
 * catalogue by `SellersModule`. Each new type changes the catalogue snapshot
 * (`apps/api/test/contracts/event-catalogue.snapshot.json`).
 */
export const SELLERS_EVENTS: readonly EventDefinition[] = [
  SellerFileCreated,
  SellerActivityChangeRequestDecided,
  TaxRegistrationRecorded,
  BusinessFileSubmitted,
  BusinessFileWithdrawn,
  BusinessFileChangesRequested,
  StoreProfilePublished,
  SellerBlogAccessChanged,
  SellerAiAccessEnabled,
  SellerCategoryProposalsGranted,
  SellerCategoryProposalsRevoked,
  SellerCultureStatusChanged,
  HandledAllergensChangedEvent,
  SellerBuyingGateChanged,
  SellerTermsNoticeDue,
  SellerPayoutAccountNoticeDue,
  TaxRegistrationDiffers,
  SellerFilePurged,
  AreaWaitingRequested,
  ApplicationReminderDue,
];
