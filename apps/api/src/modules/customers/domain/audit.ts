import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { RULE_CATEGORIES_MAX, type CustomerGroupRule } from './customer-group-rule';
import { GROUP_KINDS } from './customer-groups';
import { FOOD_CONSENT_SOURCES, FOOD_CONSENT_VERSION } from './food-preferences';

// The audited action of customers (account deletion setting), registered at boot with
// `registerAuditActions('customers', CUSTOMERS_AUDIT_ACTIONS)`. An audit field holds no free text,
// so the row names the versions and the two values; the reason an admin gave is in the
// insert-only `customers.account_deletion_settings` history, which is part of the audit
// evidence: it must never be granted UPDATE or DELETE.

/** The audit target type of the account deletion setting. */
export const ACCOUNT_DELETION_SETTINGS_TARGET = 'customers.account-deletion-settings';

const SNAPSHOT = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  waitingPeriodDays: auditField.integer(),
};

/**
 * An admin changed the Market's account deletion setting. `version` 0 is the built-in default.
 * `after` names the admin step-up proof the change spent, as the wallet switch's row does.
 */
export const AccountDeletionSettingsChanged = defineAuditAction({
  action: 'customers.account-deletion-settings.changed',
  targetType: ACCOUNT_DELETION_SETTINGS_TARGET,
  targetId: auditField.enumOf(['account-deletion-settings'] as const),
  actors: ['authenticated'],
  before: SNAPSHOT,
  after: {
    ...SNAPSHOT,
    /** The admin step-up proof the change spent: the session that verified the code, and when. */
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of an account deletion request. */
export const ACCOUNT_DELETION_REQUEST_TARGET = 'customers.account-deletion-request';

/**
 * A buyer asked to delete their account (package 5b). Target: the request; the actor is the buyer
 * on the session that asked (the audit row's actor, as every row). No free text and no personal
 * data: the waiting period and the scheduled instant.
 */
export const AccountDeletionRequested = defineAuditAction({
  action: 'customers.account-deletion.requested',
  targetType: ACCOUNT_DELETION_REQUEST_TARGET,
  actors: ['authenticated'],
  after: {
    waitingPeriodDays: auditField.integer(),
    scheduledFor: auditField.instant(),
  },
});

/** The buyer cancelled a pending request (`customer`), or signed in during the wait (`sign-in`). */
export const AccountDeletionCancelled = defineAuditAction({
  action: 'customers.account-deletion.cancelled',
  targetType: ACCOUNT_DELETION_REQUEST_TARGET,
  actors: ['authenticated'],
  after: { reason: auditField.enumOf(['customer', 'sign-in'] as const) },
});

/** The deletion job carried a request out: the account is erased. Written by the system actor. */
export const AccountDeletionCompleted = defineAuditAction({
  action: 'customers.account-deletion.completed',
  targetType: ACCOUNT_DELETION_REQUEST_TARGET,
  actors: ['system'],
  after: { waitingPeriodDays: auditField.integer() },
});

const STEP_UP_PROOF = {
  /** The admin step-up proof the action spent: the session that verified the code, and when. */
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/**
 * An admin asked for a buyer's account to be deleted (package 5c). Target: the request; the actor
 * is the admin. No free text: the ticket reference and the reason are on the request row
 * (`customers.account_deletion_requests`); the reason is redacted (set to NULL) when the request
 * closes and the ticket reference stays, and the row is part of the audit evidence. `after` names the buyer's account, the dates and the step-up proof the request spent.
 */
export const AccountDeletionRequestedByAdmin = defineAuditAction({
  action: 'customers.account-deletion.requested-by-admin',
  targetType: ACCOUNT_DELETION_REQUEST_TARGET,
  actors: ['authenticated'],
  after: {
    accountId: auditField.id(),
    waitingPeriodDays: auditField.integer(),
    scheduledFor: auditField.instant(),
    ...STEP_UP_PROOF,
  },
});

/** An admin cancelled a pending request (package 5c); the note is on the request row. */
export const AccountDeletionCancelledByAdmin = defineAuditAction({
  action: 'customers.account-deletion.cancelled-by-admin',
  targetType: ACCOUNT_DELETION_REQUEST_TARGET,
  actors: ['authenticated'],
  after: {
    accountId: auditField.id(),
    ...STEP_UP_PROOF,
  },
});

/** The audit target type of a Customers list export. */
export const CUSTOMERS_EXPORT_TARGET = 'customers.customers-export';

/**
 * An admin exported the Customers list (a bulk copy of personal data), after a fresh two-step
 * code. No search text, no filter value, no address: the file format, how many customers it holds
 * whether they were picked by id or by the list's filter, and whether it held the club levels and
 * the wallet balances. The row names the step-up proof.
 */
export const CustomersExported = defineAuditAction({
  action: 'customers.customers.exported',
  targetType: CUSTOMERS_EXPORT_TARGET,
  targetId: auditField.enumOf(['customers-export'] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['ids', 'filter'] as const),
    withClub: auditField.boolean(),
    withCredit: auditField.boolean(),
    withPoints: auditField.boolean(),
    /** The customer group the list was narrowed to; null without one, or for picked ids. */
    groupId: auditField.optional(auditField.id()),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of one customer's page. */
export const CUSTOMER_PAGE_TARGET = 'customers.customer';

/**
 * An admin opened a customer's page (or one tab of it). Target: the customer's account id. The
 * personal data on the page is the reason this is audited; the row holds none of it: only which
 * part was opened.
 */
export const CustomerPageOpened = defineAuditAction({
  action: 'customers.customer-page.opened',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    tab: auditField.enumOf(['overview', 'orders', 'money', 'activity'] as const),
  },
});

/** The audit target type of a saved filter of the Customers list. */
export const CUSTOMERS_SAVED_FILTER_TARGET = 'customers.saved-filter';

/** The lists whose filters can be shared with everyone (see `saved-view-lists.ts`). */
export const SAVED_FILTER_AUDIT_LISTS = [
  'admin.customers.customers',
  'admin.customers.seller-attributions',
] as const;
export type SavedFilterAuditList = (typeof SAVED_FILTER_AUDIT_LISTS)[number];
const savedFilterList = auditField.enumOf(SAVED_FILTER_AUDIT_LISTS);
const savedFilterVisibility = auditField.enumOf(['me', 'everyone'] as const);

/** An admin saved a Customers list filter for everyone. The name is not audited: ids and codes only. */
export const SavedFilterSharedAudit = defineAuditAction({
  action: 'customers.saved-filter.shared',
  targetType: CUSTOMERS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  after: { listKey: savedFilterList, visibility: savedFilterVisibility },
});

/**
 * An admin changed a filter that is, or was, shared with everyone: renamed it or moved it between
 * "me" and "everyone". `ownedByActor` is false when an admin with the share key changed somebody
 * else's filter.
 */
export const SavedFilterChangedAudit = defineAuditAction({
  action: 'customers.saved-filter.changed',
  targetType: CUSTOMERS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { visibility: savedFilterVisibility },
  after: {
    listKey: savedFilterList,
    visibility: savedFilterVisibility,
    renamed: auditField.boolean(),
    ownedByActor: auditField.boolean(),
  },
});

/** An admin deleted a filter that was shared with everyone. */
export const SavedFilterRemovedAudit = defineAuditAction({
  action: 'customers.saved-filter.removed',
  targetType: CUSTOMERS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { listKey: savedFilterList, visibility: savedFilterVisibility },
  after: { ownedByActor: auditField.boolean() },
});

/** The audit target type of a manual customer group (phase 2). */
export const CUSTOMER_GROUP_TARGET = 'customers.customer-group';

/**
 * The conditions of a rule group as audit fields (marketing plan PR 5.2), so who was in a group at
 * the time of a discount can be worked out later. All null for a manual group. Numbers, category
 * ids and how many areas (the codes are in
 * `customer_group_rules` under the same version); no customer.
 */
const RULE_FIELDS = {
  ordersMin: auditField.optional(auditField.integer()),
  ordersMax: auditField.optional(auditField.integer()),
  recentOrdersMin: auditField.optional(auditField.integer()),
  recentOrdersDays: auditField.optional(auditField.integer()),
  lastOrderOlderThanDays: auditField.optional(auditField.integer()),
  lastOrderWithinDays: auditField.optional(auditField.integer()),
  areaCount: auditField.optional(auditField.integer()),
  areaDays: auditField.optional(auditField.integer()),
  categoryIds: auditField.listOf(auditField.id(), RULE_CATEGORIES_MAX),
  categoryDays: auditField.optional(auditField.integer()),
};

/** The values of {@link RULE_FIELDS} for a rule, or for none. */
export const ruleAuditOf = (rule: CustomerGroupRule | null) => ({
  ordersMin: rule?.orders?.min ?? null,
  ordersMax: rule?.orders?.max ?? null,
  recentOrdersMin: rule?.recentOrders?.min ?? null,
  recentOrdersDays: rule?.recentOrders?.days ?? null,
  lastOrderOlderThanDays: rule?.lastOrder?.olderThanDays ?? null,
  lastOrderWithinDays: rule?.lastOrder?.withinDays ?? null,
  areaCount: rule?.areas?.codes.length ?? null,
  areaDays: rule?.areas?.days ?? null,
  categoryIds: rule?.categories?.ids ?? [],
  categoryDays: rule?.categories?.days ?? null,
});

/** An admin made a manual customer group. The name is a label, not audited: ids and codes only. */
export const CustomerGroupCreated = defineAuditAction({
  action: 'customers.customer-group.created',
  targetType: CUSTOMER_GROUP_TARGET,
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(GROUP_KINDS),
    version: auditField.integer(),
    ...RULE_FIELDS,
  },
});

/**
 * An admin renamed, described, archived or restored a group, or changed its conditions. What
 * changed, never the text.
 */
export const CustomerGroupChanged = defineAuditAction({
  action: 'customers.customer-group.changed',
  targetType: CUSTOMER_GROUP_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), archived: auditField.boolean(), ...RULE_FIELDS },
  after: {
    version: auditField.integer(),
    archived: auditField.boolean(),
    renamed: auditField.boolean(),
    describedChanged: auditField.boolean(),
    ruleChanged: auditField.boolean(),
    ...RULE_FIELDS,
    /**
     * On an archive (phase 2b) and on a change of the rule: whether a live promotion's customer-group segment still named the
     * group (`some`, `none`, or `unknown` when promotions could not say); `not-checked` otherwise.
     */
    liveSegmentUse: auditField.enumOf(['not-checked', 'none', 'some', 'unknown'] as const),
  },
});

/**
 * An admin added customers to a group or removed them, one by one or in bulk: how many, and
 * whether they were picked by id or by the Customers list's filter. The account ids are in the
 * customers' timelines, not here.
 */
export const CustomerGroupMembersChanged = defineAuditAction({
  action: 'customers.customer-group.members-changed',
  targetType: CUSTOMER_GROUP_TARGET,
  actors: ['authenticated'],
  after: {
    change: auditField.enumOf(['added', 'removed'] as const),
    count: auditField.integer(),
    selection: auditField.enumOf(['ids', 'filter'] as const),
  },
});

/** An admin wrote an internal note about a customer. Target: the customer; the text is sealed. */
export const CustomerNoteAdded = defineAuditAction({
  action: 'customers.customer-note.added',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  after: { noteId: auditField.id(), length: auditField.integer() },
});

/** An admin exported a customer's activity timeline, after a fresh two-step code. */
export const CustomerTimelineExported = defineAuditAction({
  action: 'customers.customer-timeline.exported',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin revealed one of a customer's full delivery addresses (phase 2b). Target: the customer;
 * the row names the address, never its content.
 */
export const CustomerAddressRevealed = defineAuditAction({
  action: 'customers.customer-address.revealed',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  after: { addressId: auditField.id() },
});

/**
 * The sections of the customer page that are super lists of another module's data (phase 2b),
 * as an export's audit row names them.
 */
export const CUSTOMER_SECTIONS = [
  'sign-ins',
  'saved-items',
  'cart-reminders',
  'cart-additions',
  'reviews',
  'seller-ratings',
  'helpful-votes',
  'review-reports',
  'consent-history',
  'assistant-conversations',
] as const;
export type CustomerSectionName = (typeof CUSTOMER_SECTIONS)[number];

/**
 * An admin exported one section of a customer's page (phase 2b) as a file. Target: the customer;
 * the row names the section, the format, the count and the step-up proof spent. No row content.
 */
export const CustomerSectionExported = defineAuditAction({
  action: 'customers.customer-section.exported',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    section: auditField.enumOf(CUSTOMER_SECTIONS),
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of one seller's Customers list (customers management phase 3). */
export const SELLER_CUSTOMERS_TARGET = 'customers.seller-customers';

/**
 * A seller's team member exported the shop's Customers list. Target: the seller. Codes and first
 * names only are in the file; the row holds the format, the count and how the rows were picked,
 * never a code, a search text or a filter value.
 */
export const SellerCustomersExported = defineAuditAction({
  action: 'customers.seller-customers.exported',
  targetType: SELLER_CUSTOMERS_TARGET,
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['codes', 'filter'] as const),
  },
});

/** The audit target type of a seller's invite link (customers management phase 4a). */
export const SELLER_INVITE_LINK_TARGET = 'customers.seller-invite-link';

/**
 * A seller's team member drew the shop's invite link, the first or a new one that revoked the old.
 * Target: the new link. The token is not audited: it is public, but the link id names it.
 */
export const SellerInviteLinkDrawn = defineAuditAction({
  action: 'customers.seller-invite-link.drawn',
  targetType: SELLER_INVITE_LINK_TARGET,
  actors: ['authenticated'],
  after: { sellerId: auditField.id(), replacedLinkId: auditField.optional(auditField.id()) },
});

/**
 * An admin rejected a customer's attribution to a seller, or restored it (phase 4a): it decides
 * whether the customer counts as the seller's exclusive customer, so it changes the seller's
 * perks. Target: the customer.
 */
export const SellerAttributionDecided = defineAuditAction({
  action: 'customers.seller-attribution.decided',
  targetType: CUSTOMER_PAGE_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['active', 'rejected'] as const) },
  after: {
    status: auditField.enumOf(['active', 'rejected'] as const),
    sellerId: auditField.id(),
    version: auditField.integer(),
  },
});

/** The audit target type of an attributions list export. */
export const SELLER_ATTRIBUTIONS_EXPORT_TARGET = 'customers.seller-attributions-export';

/** An admin exported the attributions list (it holds sign-in addresses), after a fresh two-step code. */
export const SellerAttributionsExported = defineAuditAction({
  action: 'customers.seller-attributions.exported',
  targetType: SELLER_ATTRIBUTIONS_EXPORT_TARGET,
  targetId: auditField.enumOf(['seller-attributions-export'] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['ids', 'filter'] as const),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of a buyer's food preferences (DA5); the target id is the account. */
export const FOOD_PREFERENCES_TARGET = 'customers.food-preferences';

const FOOD_CONSENT = {
  /** The version of the consent text the buyer agreed to, and where. */
  consentVersion: auditField.enumOf([FOOD_CONSENT_VERSION] as const),
  consentSource: auditField.enumOf(FOOD_CONSENT_SOURCES),
};

/**
 * The buyer saved their food preferences after giving consent (diet and allergen plan, DA5). The
 * row is the consent's evidence: the text version and the source, never a code of the profile
 * (health-related data stays sealed in `customers.food_preferences`).
 */
export const FoodPreferencesSaved = defineAuditAction({
  action: 'customers.food-preferences.saved',
  targetType: FOOD_PREFERENCES_TARGET,
  actors: ['authenticated'],
  after: { ...FOOD_CONSENT, firstSave: auditField.boolean() },
});

/** The buyer removed their food preferences, which withdraws the consent. Nothing else is named. */
export const FoodPreferencesRemoved = defineAuditAction({
  action: 'customers.food-preferences.removed',
  targetType: FOOD_PREFERENCES_TARGET,
  actors: ['authenticated'],
});

export const CUSTOMERS_AUDIT_ACTIONS = [
  AccountDeletionSettingsChanged,
  AccountDeletionRequested,
  AccountDeletionCancelled,
  AccountDeletionCompleted,
  AccountDeletionRequestedByAdmin,
  AccountDeletionCancelledByAdmin,
  CustomersExported,
  CustomerPageOpened,
  SavedFilterSharedAudit,
  SavedFilterChangedAudit,
  SavedFilterRemovedAudit,
  CustomerGroupCreated,
  CustomerGroupChanged,
  CustomerGroupMembersChanged,
  CustomerNoteAdded,
  CustomerTimelineExported,
  CustomerAddressRevealed,
  CustomerSectionExported,
  SellerCustomersExported,
  SellerInviteLinkDrawn,
  SellerAttributionDecided,
  SellerAttributionsExported,
  FoodPreferencesSaved,
  FoodPreferencesRemoved,
] as const;
