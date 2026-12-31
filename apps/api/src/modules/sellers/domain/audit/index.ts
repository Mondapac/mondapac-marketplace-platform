import { ORDER_ALERT_TONES, ORDER_ALERT_VOLUMES } from '../order-alerts';
import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type { AuditActionDefinition } from '@mondapac/shared-kernel';
import { ALLERGEN_CODES } from '@mondapac/shared-kernel';
import { CHANGE_PARTS, CHANGE_REASONS } from '../changes-request';
import { REGISTER_OUTCOMES, REGISTER_STATES } from '../register-check';
import { OBSERVED_REGISTER_OUTCOMES } from '../review-check';
import { PAUSE_REASONS, STORE_STATUS_KINDS } from '../store-status';
import { HANDLED_ALLERGENS_MAX } from '../handled-allergens';

// The audited actions of sellers (sellers design 9; platform-audit 3.2), registered at boot with
// `registerAuditActions('sellers', SELLERS_AUDIT_ACTIONS)` and written through sellers' own
// AUDIT_WRITER in the unit of the change. Ids, codes and instants only: never a name, phone,
// address, identifier, reason text or register value (VER-13, design 8.3). Every new or changed
// action changes the checked-in catalogue snapshot, for the security review.
//
// Slice 7a-read: the audited decrypting read. Slice 7a-decide: the manual register check (approve
// and reject are audited by `identity`, design 9). Later slices add the other review checks and the
// admin edits of design 9.

/** The audit target type of a seller (the file's id is the seller's id). */
export const SELLER_TARGET = 'sellers.seller';

/** What a decrypting read was for (design 9, Hassan M4). */
export const BUSINESS_DETAILS_READ_KINDS = ['review', 'reviewer-details'] as const;
export type BusinessDetailsReadKind = (typeof BUSINESS_DETAILS_READ_KINDS)[number];

/**
 * An admin read a seller's business details in clear. One row per read, in the same unit as the
 * read; a refused row means nothing is returned. `revisionId` names the revision the reviewer
 * saw; `previousRevisionId` the approved one shown beside it, when there was one.
 */
export const BusinessDetailsViewed = defineAuditAction({
  action: 'sellers.business-details.viewed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    readKind: auditField.enumOf(BUSINESS_DETAILS_READ_KINDS),
    revisionId: auditField.id(),
    previousRevisionId: auditField.optional(auditField.id()),
  },
});

/**
 * A reviewer recorded what they read in the register by hand for a pending revision (design 3.4,
 * 9; AC 32): the revision and the outcome code only, never the identifier or a register value.
 */
export const ManualRegisterCheckRecorded = defineAuditAction({
  action: 'sellers.register.manual-check-recorded',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    revisionId: auditField.id(),
    observedOutcome: auditField.enumOf(OBSERVED_REGISTER_OUTCOMES),
  },
});

/**
 * The Seller Owner sent the business file for review (Audit log upgrade, PR 4.1): the revision that
 * now waits. Ids and codes only; what the file says is in the revision, sealed.
 */
export const SellerFileSubmittedAudit = defineAuditAction({
  action: 'sellers.seller-file.submitted',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    revisionId: auditField.id(),
    resubmission: auditField.boolean(),
  },
});

/** The Seller Owner took the waiting business file back before a decision (PR 4.1). */
export const SellerFileWithdrawnAudit = defineAuditAction({
  action: 'sellers.seller-file.withdrawn',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { revisionId: auditField.id() },
});

/**
 * A reviewer decided a seller's request to join a culture (ADR-0047 decision 3; PR 4.1). Target: the
 * seller. Never the reason text.
 */
export const SellerCultureDecidedAudit = defineAuditAction({
  action: 'sellers.seller-culture.decided',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['requested'] as const) },
  after: {
    cultureId: auditField.id(),
    status: auditField.enumOf(['approved', 'rejected'] as const),
  },
});

/**
 * An approval was taken back right after it was written, because the culture had changed meanwhile
 * (the guard of ADR-0048; PR 4.1): without this row the log would end on "approved".
 * Catalog's last resort runs as `ANONYMOUS` (the gate gives an in-process call of that rule no
 * person), so the row names the seller in `boundSubjectId` (W4a), and the correlation id leads to
 * the admin's own change of the culture.
 */
export const SellerCultureApprovalTakenBackAudit = defineAuditAction({
  action: 'sellers.seller-culture.approval-taken-back',
  targetType: SELLER_TARGET,
  actors: ['authenticated', 'anonymous', 'system'],
  before: { status: auditField.enumOf(['approved'] as const) },
  after: {
    cultureId: auditField.id(),
    status: auditField.enumOf(['requested'] as const),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A reviewer asked a seller to change parts of the application (ADR-0071 decision 1): the revision,
 * the part codes and, in the same order, the reason codes. Never a text the reviewer wrote.
 */
export const ChangesRequested = defineAuditAction({
  action: 'sellers.seller-file.changes-requested',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    revisionId: auditField.id(),
    parts: auditField.listOf(auditField.enumOf(CHANGE_PARTS), CHANGE_PARTS.length),
    reasons: auditField.listOf(auditField.enumOf(CHANGE_REASONS), CHANGE_PARTS.length),
  },
});

/**
 * A reviewer asked the register again for a seller's current identifier (design 7.7): where the
 * identifier stood before, what the register answered and where it stands now. Codes only, never
 * the identifier or a register value. The identifier is opened on the server for the call; this
 * row is also the record of that (a call whose row could not be written is an error in the log).
 */
export const RegisterRelookupRequested = defineAuditAction({
  action: 'sellers.register.relookup-requested',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { state: auditField.enumOf(REGISTER_STATES) },
  after: {
    answer: auditField.enumOf(REGISTER_OUTCOMES),
    state: auditField.enumOf(REGISTER_STATES),
  },
});

/**
 * An admin deleted the business name that came from the register, on the register's notice (ADR-0071
 * decision 3): from how many submissions, and whether a waiting one was withdrawn. Never the name.
 */
export const RegisterNameRemoved = defineAuditAction({
  action: 'sellers.register.name-removed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { revisions: auditField.integer(), submissionWithdrawn: auditField.boolean() },
});

/**
 * An admin sent the reminder of an unfinished application by hand (seller sign-up journey PR 4.1): which
 * one of the application's reminders it was. Never the address.
 */
export const ApplicationReminderSent = defineAuditAction({
  action: 'sellers.application-reminder.sent',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { reminder: auditField.integer() },
});

/**
 * A seller's minimum order was set, changed or cleared (design 9, 18 decision 8): the amount
 * before and after, absent meaning "no minimum". Not personal data.
 */
export const MinimumOrderChanged = defineAuditAction({
  action: 'sellers.minimum-order.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { minimumOrder: auditField.optional(auditField.money()) },
  after: { minimumOrder: auditField.optional(auditField.money()) },
});

/**
 * A seller changed how the shop's panel rings for a waiting order (panel sound phase 1): the three
 * choices before and after, absent meaning "as the platform set it". Not personal data.
 */
export const OrderAlertsChanged = defineAuditAction({
  action: 'sellers.order-alerts.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: {
    tone: auditField.optional(auditField.enumOf(ORDER_ALERT_TONES)),
    volume: auditField.optional(auditField.enumOf(ORDER_ALERT_VOLUMES)),
    repeat: auditField.optional(auditField.boolean()),
    phoneNotifications: auditField.optional(auditField.boolean()),
  },
  after: {
    tone: auditField.optional(auditField.enumOf(ORDER_ALERT_TONES)),
    volume: auditField.optional(auditField.enumOf(ORDER_ALERT_VOLUMES)),
    repeat: auditField.optional(auditField.boolean()),
    phoneNotifications: auditField.optional(auditField.boolean()),
  },
});

/** At most seven days of the most periods a Market may allow, and the most special days of one. */
const WEEK_PERIODS_MAX = 84;
const SPECIAL_ENTRIES_MAX = 256;
const storeHoursFields = {
  /** True: the store has no hours of its own and `week` is empty. */
  followsMarket: auditField.boolean(),
  /** One number per period: the ISO weekday, then four digits each of start minute and length. */
  week: auditField.listOf(auditField.integer(), WEEK_PERIODS_MAX),
  /** Closed special days, as yyyymmdd. */
  closedDates: auditField.listOf(auditField.integer(), SPECIAL_ENTRIES_MAX),
  /** One number per period of an open special day: yyyymmdd, start minute, length. */
  specialPeriods: auditField.listOf(auditField.integer(), SPECIAL_ENTRIES_MAX),
};

/**
 * A seller changed the store's opening hours or special days (ADR-0064 decision 9). Public data;
 * the numbers read as they are written: 105400480 is Monday, minute 540 (09:00), 480 minutes. The
 * names of special days are free text, so the row only says that one changed.
 */
export const StoreHoursChanged = defineAuditAction({
  action: 'sellers.store-hours.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: storeHoursFields,
  after: { ...storeHoursFields, labelsChanged: auditField.boolean() },
});

/**
 * A member set the store busy, paused it or closed it for days (ADR-0064 decision 9). `replacedId`:
 * the busy time, pause or closing it took the place of. Dates are yyyymmdd. The closing message is
 * free text, so the row only says whether there is one; `confirmedOrders` is how many open orders
 * the member was shown and confirmed.
 */
export const StoreStatusSet = defineAuditAction({
  action: 'sellers.store-status.set',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { replacedId: auditField.optional(auditField.id()) },
  after: {
    periodId: auditField.id(),
    kind: auditField.enumOf(STORE_STATUS_KINDS),
    startsAt: auditField.optional(auditField.instant()),
    until: auditField.optional(auditField.instant()),
    extraMinutes: auditField.optional(auditField.integer()),
    reason: auditField.optional(auditField.enumOf(PAUSE_REASONS)),
    firstDate: auditField.optional(auditField.integer()),
    lastDate: auditField.optional(auditField.integer()),
    hasMessage: auditField.optional(auditField.boolean()),
    confirmedOrders: auditField.optional(auditField.integer()),
  },
});

/** A member ended a busy time, a pause or a closing before it passed (ADR-0064 decision 9). */
export const StoreStatusEnded = defineAuditAction({
  action: 'sellers.store-status.ended',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { periodId: auditField.id(), kind: auditField.enumOf(STORE_STATUS_KINDS) },
});

/**
 * A seller changed the allergens handled on site (diet and allergen plan, decision P2): the codes
 * before and after, in the shared list's order. Public safety data, not personal.
 */
export const HandledAllergensChanged = defineAuditAction({
  action: 'sellers.handled-allergens.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: {
    allergens: auditField.listOf(auditField.enumOf(ALLERGEN_CODES), HANDLED_ALLERGENS_MAX),
  },
  after: { allergens: auditField.listOf(auditField.enumOf(ALLERGEN_CODES), HANDLED_ALLERGENS_MAX) },
});

/**
 * A seller saved the public texts of the store profile (design 9; slice 12 part 2): the revision
 * made and its number. The text itself, and its hash, are never in the row (design 8.3).
 */
export const StoreProfileSaved = defineAuditAction({
  action: 'sellers.store-profile.saved',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { revisionId: auditField.id(), revisionNo: auditField.integer() },
});

/** The images a store can have (design 3.7). */
export const STORE_IMAGE_AUDIT_KINDS = ['logo', 'banner'] as const;

/**
 * A seller set, replaced or removed the logo or the banner of the store (design 9; slice 12
 * part 2). Ids and the kind only: `imageId` is absent while the store has no image of that kind.
 */
export const StoreImageChanged = defineAuditAction({
  action: 'sellers.store-image.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.optional(auditField.id()) },
  after: {
    kind: auditField.enumOf(STORE_IMAGE_AUDIT_KINDS),
    imageId: auditField.optional(auditField.id()),
  },
});

/**
 * The system read a seller's store name, phone and operating address in clear to hand them to the
 * real-time carrier as the pickup of a paid seller order (SHP-02/03). One row per read, in a unit
 * of the read; a refused row means nothing is returned. `revisionId` names the approved revision
 * read; `sellerOrderId` the seller order the pickup is for. The actor is `system` for the first
 * booking, or the admin who asked "Book another courier" (`sellers.rebook-carrier-pickup`).
 */
export const PickupDetailsReadForCarrier = defineAuditAction({
  action: 'sellers.pickup-details.read-for-carrier',
  targetType: SELLER_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    revisionId: auditField.id(),
    sellerOrderId: auditField.id(),
  },
});

/**
 * The legal name, the store name and the business identifier of a seller were read for the invoice of
 * one paid seller order (tax 3.1). One row per read; a refused row means nothing is returned.
 */
export const IdentityReadForInvoice = defineAuditAction({
  action: 'sellers.business-identity.read-for-invoice',
  targetType: SELLER_TARGET,
  actors: ['system'],
  after: {
    revisionId: auditField.id(),
    sellerOrderId: auditField.id(),
  },
});

/**
 * A buyer opened the page of a paid pickup order and was shown the shop's operating address
 * (seller panel upgrade 0.2). One row per read, in a unit of the read; a refused row means nothing
 * is returned. Ids only, never the address: `revisionId` names the approved revision read,
 * `sellerOrderId` the buyer's own seller order. The actor is that buyer.
 */
export const PickupAddressReadByBuyer = defineAuditAction({
  action: 'sellers.pickup-address.read-by-buyer',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    revisionId: auditField.id(),
    sellerOrderId: auditField.id(),
  },
});

/**
 * An admin switched a seller's blog access on or off (blog package 1). `unpublishLive`: the admin
 * also asked for the seller's live posts to be taken off the site (only when switching off).
 */
export const BlogAccessChanged = defineAuditAction({
  action: 'sellers.blog-access.change',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { enabled: auditField.boolean() },
  after: { enabled: auditField.boolean(), unpublishLive: auditField.boolean() },
});

/**
 * An admin switched whether a seller may propose categories (SEL-26; sellers design 9, "who,
 * when, before and after"). Flags only.
 */
export const CategoryProposalsChanged = defineAuditAction({
  action: 'sellers.category-proposals.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { enabled: auditField.boolean() },
  after: { enabled: auditField.boolean() },
});

/**
 * An admin switched AI on or off for a seller (SEL-25; ADR-0019 decision 7). Flags only.
 */
export const AiAccessChanged = defineAuditAction({
  action: 'sellers.ai-access.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { enabled: auditField.boolean() },
  after: { enabled: auditField.boolean() },
});

/**
 * An admin switched one of a seller's Offer review flags (SEL-25; risk-based Offer approval slice
 * 4, ADR-0051 decision 4): before and after only. The admin's reason is text, so it is never in
 * the row: it is kept in `sellers.offer_review_flag_changes` with the same unit and instant.
 * `stepUpVerifiedAt` is when the admin's fresh two-step code spent by the change was verified
 * (the protected flags only).
 */
export const OfferReviewTrustChanged = defineAuditAction({
  action: 'sellers.offer-review-trust.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: { on: auditField.boolean(), stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

/** The full-review flag (R6) of a seller changed; see {@link OfferReviewTrustChanged}. */
export const OfferReviewFullReviewChanged = defineAuditAction({
  action: 'sellers.offer-review-full-review.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: { on: auditField.boolean() },
});

/** The seller's Offer review stop (R0) changed; see {@link OfferReviewTrustChanged}. */
export const OfferReviewStopChanged = defineAuditAction({
  action: 'sellers.offer-review-stop.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: { on: auditField.boolean(), stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

/**
 * An admin replaced a seller's business activities (ADR-0040 decision 4): the main activity and the
 * extras before and after, as ids. The admin's reason is text, so it is never in the row: it is
 * kept in the seller's activity change log (`seller_business_activity_changes`) with the same
 * unit and instant. `mainActivityId` is absent before the first assignment.
 */
export const BusinessActivitiesChanged = defineAuditAction({
  action: 'sellers.business-activities.change',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: {
    mainActivityId: auditField.optional(auditField.id()),
    extraActivityIds: auditField.listOf(auditField.id(), 9),
  },
  after: {
    mainActivityId: auditField.id(),
    extraActivityIds: auditField.listOf(auditField.id(), 9),
  },
});

/**
 * The system attached a seller to cultures at signup (multi-culture package 2; ADR-0048): the
 * ones with no required certificate approved at once, the others requested. Ids and counts only.
 * One row per attach, in the unit of the memberships.
 */
export const CulturesAttachedAtSignup = defineAuditAction({
  action: 'sellers.cultures.attached-at-signup',
  targetType: SELLER_TARGET,
  actors: ['system'],
  after: {
    approvedCultureIds: auditField.listOf(auditField.id(), 200),
    requestedCultureIds: auditField.listOf(auditField.id(), 200),
  },
});

/**
 * An admin edited the display names of a service area (ADR-0041). The target is an id derived from
 * the Market's area code; a name is free text and is never put in the log, only how many languages
 * were set and how many were restored to the configured name.
 */
export const ServiceAreaNamesChanged = defineAuditAction({
  action: 'sellers.service-area.change',
  targetType: 'sellers.service-area',
  actors: ['authenticated'],
  after: { namesSet: auditField.integer(), namesRestored: auditField.integer() },
});

/**
 * The platform seeded one ServiceArea of the Market from configuration (ADR-0060 decision 1): the
 * store had no area, so each configured area was inserted once, as the system actor. How many
 * postcode entries it holds and whether an outline came with it; never a postcode or a name.
 */
export const ServiceAreaSeeded = defineAuditAction({
  action: 'sellers.service-area.seeded',
  targetType: 'sellers.service-area',
  actors: ['system'],
  after: { postcodeEntries: auditField.integer(), outline: auditField.boolean() },
});

/**
 * The platform seeded the fleets that serve one ServiceArea from the fleets' lists in
 * config/markets (ADR-0060 phase 5), once per Market, as the system actor. How many fleets serve
 * it now; never a fleet setting.
 */
export const ServiceAreaFleetsSeeded = defineAuditAction({
  action: 'sellers.service-area.fleets-seeded',
  targetType: 'sellers.service-area',
  actors: ['system'],
  after: { fleetCount: auditField.integer() },
});

/**
 * An admin switched seller sign-up or delivery of a service area on or off (ADR-0060 phase 2),
 * with a fresh two-step code. Which switch, its value before and after, the area's new version
 * and when the code was verified; never a postcode, a name or the admin's note.
 */
export const ServiceAreaSwitched = defineAuditAction({
  action: 'sellers.service-area.switched',
  targetType: 'sellers.service-area',
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: {
    switch: auditField.enumOf(['seller-onboarding', 'delivery'] as const),
    on: auditField.boolean(),
    version: auditField.integer(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin added a service area (ADR-0060 phase 3) with a fresh two-step code: its first version,
 * how many postcode entries and postcodes it holds and whether an outline was built; never a
 * postcode, a name, the code or the admin's note (the area's history row keeps the values).
 */
export const ServiceAreaCreated = defineAuditAction({
  action: 'sellers.service-area.created',
  targetType: 'sellers.service-area',
  actors: ['authenticated'],
  after: {
    version: auditField.integer(),
    postcodeEntries: auditField.integer(),
    postcodeCount: auditField.integer(),
    outline: auditField.boolean(),
    fleetCount: auditField.integer(),
    sellersMoved: auditField.integer(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin edited a service area (ADR-0060 phase 3) with a fresh two-step code: the version before
 * and after, which of name, region, postcodes and fleets (phase 5) changed, how many fleets serve
 * it, how many entries it holds now and whether
 * the outline was rebuilt; never a value.
 */
export const ServiceAreaEdited = defineAuditAction({
  action: 'sellers.service-area.edited',
  targetType: 'sellers.service-area',
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: {
    version: auditField.integer(),
    name: auditField.boolean(),
    region: auditField.boolean(),
    postcodes: auditField.boolean(),
    postcodeEntries: auditField.integer(),
    outline: auditField.boolean(),
    fleets: auditField.boolean(),
    fleetCount: auditField.integer(),
    sellersMoved: auditField.integer(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin archived a service area (ADR-0060 phase 3) with a fresh two-step code: both switches
 * went off and its postcodes were freed; the code stays reserved. The switches and entry count
 * before, the version after.
 */
export const ServiceAreaArchived = defineAuditAction({
  action: 'sellers.service-area.archived',
  targetType: 'sellers.service-area',
  actors: ['authenticated'],
  before: {
    version: auditField.integer(),
    sellerOnboarding: auditField.boolean(),
    delivery: auditField.boolean(),
    postcodeEntries: auditField.integer(),
  },
  after: {
    version: auditField.integer(),
    sellersMoved: auditField.integer(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** Which way a seller moved, seen from the area the admin changed. */
export const SERVICE_AREA_MOVE_DIRECTIONS = ['in', 'out'] as const;

/**
 * A seller's stored service area changed because an admin changed an area (ADR-0060 decision 7):
 * one row per moved seller, on the seller (its Activity tab shows it), in the unit of the area
 * change, whose own audit row has the count. Which way it moved and the area's version after;
 * never a postcode or an area name (the area's history row names the codes).
 */
export const ServiceAreaSellerMoved = defineAuditAction({
  action: 'sellers.seller.service-area-moved',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    direction: auditField.enumOf(SERVICE_AREA_MOVE_DIRECTIONS),
    areaVersion: auditField.integer(),
  },
});

/**
 * An admin downloaded a seller's Activity as a file (seller page v2, phase 9): the format, how the
 * rows were chosen and how many. The file holds no value, so this row is the record of who took it.
 */
export const SellerActivityExported = defineAuditAction({
  action: 'sellers.seller-activity.exported',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    selection: auditField.enumOf(['ids', 'matching'] as const),
    rowCount: auditField.integer(),
  },
});

/**
 * An approved seller asked for another set of business activities (business activities v2 phase
 * 3). Ids only; the note stays in the request row.
 */
export const ActivityChangeRequested = defineAuditAction({
  action: 'sellers.activity-change-request.create',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    requestId: auditField.id(),
    mainActivityId: auditField.id(),
    extraActivityIds: auditField.listOf(auditField.id(), 9),
  },
});

/**
 * A seller's change request was closed: approved or turned down by an admin, or withdrawn by the
 * seller. The reason stays in the request row; an approval also writes
 * `sellers.business-activities.change` when the set changed.
 */
export const ActivityChangeRequestClosed = defineAuditAction({
  action: 'sellers.activity-change-request.close',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: {
    requestId: auditField.id(),
    outcome: auditField.enumOf(['approved', 'turned-down', 'withdrawn'] as const),
  },
});

/** An admin took the Requests file of business activity changes (CSV or XLSX). */
export const ActivityChangeRequestsExported = defineAuditAction({
  action: 'sellers.activity-change-requests.exported',
  targetType: 'sellers.activity-change-requests',
  targetId: auditField.enumOf(['activity-change-requests'] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    selection: auditField.enumOf(['ids', 'matching'] as const),
    rowCount: auditField.integer(),
  },
});

/**
 * An admin opened a postcode on the seller map and got the names of its shops (ADR-0074 decision
 * 7.3): the postcode and how many names, one row per answer. The one named exception to "no
 * personal data in the audit log" (platform.md 3.3): so it holds no seller id and no store name, and
 * its target is a fixed code.
 */
export const SellerMapPostcodeOpened = defineAuditAction({
  action: 'sellers.seller-map.postcode-opened',
  targetType: 'sellers.seller-map',
  targetId: auditField.enumOf(['seller-map'] as const),
  actors: ['authenticated'],
  after: { postcode: auditField.postcode(), sellerCount: auditField.integer() },
});

/**
 * An admin recorded, changed, corrected or confirmed a seller's tax registration (ADR-0073 decisions
 * 2.6, 2.7 and 10.3). Before: the period corrected, closed or confirmed; absent for a first one.
 * After: the period now in its place. The reason is text, so only `reasonGiven` says it exists; it is
 * kept, encrypted, with the change of the same id. Never the business number or a file name.
 */
export const TaxRegistrationChanged = defineAuditAction({
  action: 'sellers.tax-registration.changed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: {
    periodId: auditField.optional(auditField.id()),
    registered: auditField.optional(auditField.boolean()),
    validFrom: auditField.optional(auditField.instant()),
    profileVersion: auditField.integer(),
  },
  after: {
    kind: auditField.enumOf(['first', 'change', 'correct', 'confirm']),
    changeId: auditField.id(),
    periodId: auditField.id(),
    registered: auditField.boolean(),
    /** Absent for an answer confirmed before the approval: its period does not exist yet. */
    validFrom: auditField.optional(auditField.instant()),
    profileVersion: auditField.integer(),
    ordersAffected: auditField.integer(),
    evidenceFiles: auditField.integer(),
    reasonGiven: auditField.boolean(),
    decisionMode: auditField.enumOf(['single']),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** A seller reported its own tax registration, which changes nothing yet (ADR-0073 decision 2.6). */
export const TaxReportSent = defineAuditAction({
  action: 'sellers.tax-report.sent',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { reportId: auditField.id(), registered: auditField.boolean() },
});

/**
 * A report ended: the register agreed (`matched`, by whoever asked it, the monthly job included), an
 * admin recorded or turned it down, or the seller took it back.
 */
export const TaxReportClosed = defineAuditAction({
  action: 'sellers.tax-report.closed',
  targetType: SELLER_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    reportId: auditField.id(),
    registered: auditField.boolean(),
    outcome: auditField.enumOf(['matched', 'recorded', 'turned-down', 'withdrawn'] as const),
    refusal: auditField.optional(
      auditField.enumOf(['no-document', 'document-unclear', 'other-status'] as const),
    ),
    /** The period the register's agreement wrote; absent when it only settled the one in force. */
    periodId: auditField.optional(auditField.id()),
  },
});

const TAX_EVIDENCE_SNAPSHOT = {
  evidenceId: auditField.id(),
  fileType: auditField.enumOf(['pdf', 'jpeg']),
  byteSize: auditField.integer(),
};

/** An admin uploaded an evidence file for a tax registration change (ADR-0073 decision 10.4). */
export const TaxEvidenceUploaded = defineAuditAction({
  action: 'sellers.tax-evidence.uploaded',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: TAX_EVIDENCE_SNAPSHOT,
});

/** An admin removed an evidence file no change had used yet. */
export const TaxEvidenceRemoved = defineAuditAction({
  action: 'sellers.tax-evidence.removed',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  before: TAX_EVIDENCE_SNAPSHOT,
});

/** An admin downloaded an evidence file; without this row nothing is sent. */
export const TaxEvidenceDownloaded = defineAuditAction({
  action: 'sellers.tax-evidence.downloaded',
  targetType: SELLER_TARGET,
  actors: ['authenticated'],
  after: { ...TAX_EVIDENCE_SNAPSHOT, changeId: auditField.optional(auditField.id()) },
});

/**
 * The purge deleted an application that was never approved (design 8.4; seller sign-up PR 0.6b): why,
 * the last work on it and the period that had passed. The seller's id is the only thing left of it here.
 */
export const SellerFilePurgedAudit = defineAuditAction({
  action: 'sellers.seller-file.purged',
  targetType: SELLER_TARGET,
  actors: ['system'],
  after: {
    reason: auditField.enumOf(['unfinished', 'rejected']),
    lastWorkAt: auditField.instant(),
    keptMonths: auditField.integer(),
  },
});

/** The two-step code of a change of a limit. */
const LIMIT_APPROVED = {
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};
const MINIMUM_ORDER_LIMIT_FIELD = auditField.enumOf(['minimum-order-max'] as const);

/** An admin changed the highest minimum order a seller may set: `before` is the amount in force, `after` the one that starts. */
export const MinimumOrderLimitChanged = defineAuditAction({
  action: 'sellers.minimum-order-limit.change',
  targetType: 'sellers.minimum-order-limit',
  actors: ['authenticated'],
  before: { amount: auditField.money() },
  after: {
    setting: MINIMUM_ORDER_LIMIT_FIELD,
    amount: auditField.money(),
    startsAt: auditField.instant(),
    ...LIMIT_APPROVED,
  },
});

/** An admin cancelled a change of the highest minimum order a seller may set before its start: `after` is the amount that stays. */
export const MinimumOrderLimitCancelled = defineAuditAction({
  action: 'sellers.minimum-order-limit.cancel',
  targetType: 'sellers.minimum-order-limit',
  actors: ['authenticated'],
  before: {
    setting: MINIMUM_ORDER_LIMIT_FIELD,
    amount: auditField.money(),
    startsAt: auditField.instant(),
  },
  after: { amount: auditField.money(), ...LIMIT_APPROVED },
});

/** Every audited action of sellers, for its module's registration. */
export const SELLERS_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  MinimumOrderLimitChanged,
  MinimumOrderLimitCancelled,
  SellerFilePurgedAudit,
  BusinessDetailsViewed,
  ManualRegisterCheckRecorded,
  ChangesRequested,
  SellerFileSubmittedAudit,
  SellerFileWithdrawnAudit,
  SellerCultureDecidedAudit,
  SellerCultureApprovalTakenBackAudit,
  RegisterRelookupRequested,
  RegisterNameRemoved,
  ApplicationReminderSent,
  MinimumOrderChanged,
  HandledAllergensChanged,
  OrderAlertsChanged,
  StoreHoursChanged,
  StoreStatusSet,
  StoreStatusEnded,
  SellerActivityExported,
  StoreProfileSaved,
  StoreImageChanged,
  PickupDetailsReadForCarrier,
  IdentityReadForInvoice,
  PickupAddressReadByBuyer,
  BlogAccessChanged,
  CategoryProposalsChanged,
  AiAccessChanged,
  OfferReviewTrustChanged,
  OfferReviewFullReviewChanged,
  OfferReviewStopChanged,
  TaxRegistrationChanged,
  TaxReportSent,
  TaxReportClosed,
  TaxEvidenceUploaded,
  TaxEvidenceRemoved,
  TaxEvidenceDownloaded,
  BusinessActivitiesChanged,
  ActivityChangeRequested,
  ActivityChangeRequestClosed,
  ActivityChangeRequestsExported,
  SellerMapPostcodeOpened,
  CulturesAttachedAtSignup,
  ServiceAreaNamesChanged,
  ServiceAreaSeeded,
  ServiceAreaSwitched,
  ServiceAreaFleetsSeeded,
  ServiceAreaCreated,
  ServiceAreaEdited,
  ServiceAreaArchived,
  ServiceAreaSellerMoved,
]);
