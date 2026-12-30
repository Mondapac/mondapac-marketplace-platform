import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { DELIVERY_LIMIT_NAMES } from './delivery-limits';

// The audited actions of shipping, registered at boot with
// `registerAuditActions('shipping', SHIPPING_AUDIT_ACTIONS)`. Ids and whole numbers only.

// Fleet-selection models (delivery models, package 3). Audit enum values are kebab-case (the
// vocabulary has no underscore): `fixed-priority`, `same-day`, `mondapac-drive`. No name is audited: the vocabulary has no
// free text, so a model is identified by its id and described by its kind, weights and order.

const MODEL_KIND_FIELD = auditField.enumOf(['cheapest', 'weighted', 'fixed-priority'] as const);
const FLEET_FIELD = auditField.enumOf([
  'mondapac-drive',
  'uber-direct',
  'zoom2u',
  'doordash-drive',
  'auspost',
  'fake-test',
] as const);

/** What a model is, for an audit row: weights are null unless `weighted`, order is empty unless `fixed_priority`. */
const MODEL_SHAPE = {
  kind: MODEL_KIND_FIELD,
  version: auditField.integer(),
  weightPrice: auditField.optional(auditField.integer()),
  weightEta: auditField.optional(auditField.integer()),
  weightReliability: auditField.optional(auditField.integer()),
  order: auditField.listOf(FLEET_FIELD, 8),
} as const;

/** The audit target type of a fleet-selection model. */
export const FLEET_MODEL_TARGET = 'shipping.fleet-selection-model';
/** The audit target type of the active model of a delivery method (the id is the method). */
export const FLEET_ASSIGNMENT_TARGET = 'shipping.fleet-selection-assignment';
/** The audit target type of a fleet's reliability score in a Market (the id is the fleet). */
export const FLEET_RELIABILITY_TARGET = 'shipping.fleet-reliability';

/**
 * An admin created a fleet-selection model. `requestId` names the System request whose approval
 * created it (the create waits for approval where the Market reviews area delivery); null for a
 * create done at once.
 */
export const FleetModelCreated = defineAuditAction({
  action: 'shipping.fleet-model.created',
  targetType: FLEET_MODEL_TARGET,
  actors: ['authenticated'],
  after: { ...MODEL_SHAPE, requestId: auditField.optional(auditField.id()) },
});

/** An admin edited a model (its name, kind, weights or order). */
export const FleetModelEdited = defineAuditAction({
  action: 'shipping.fleet-model.edited',
  targetType: FLEET_MODEL_TARGET,
  actors: ['authenticated'],
  before: MODEL_SHAPE,
  after: MODEL_SHAPE,
});

/**
 * An admin made a model the active one for a delivery method, or put the built-in default order
 * back (`modelId` null). The target is the method.
 */
export const FleetModelActivated = defineAuditAction({
  action: 'shipping.fleet-model.activated',
  targetType: FLEET_ASSIGNMENT_TARGET,
  targetId: auditField.enumOf(['instant', 'same-day', 'scheduled'] as const),
  actors: ['authenticated'],
  before: { modelId: auditField.optional(auditField.id()) },
  after: { modelId: auditField.optional(auditField.id()) },
});

/** An admin set the reliability score (0 to 100) of a fleet. The target is the fleet. */
export const FleetReliabilitySet = defineAuditAction({
  action: 'shipping.fleet-reliability.set',
  targetType: FLEET_RELIABILITY_TARGET,
  targetId: FLEET_FIELD,
  actors: ['authenticated'],
  before: { score: auditField.optional(auditField.integer()) },
  after: { score: auditField.integer() },
});

/**
 * A reviewer rejected, or its author withdrew, an edit of a model in Admin Inbox › System requests,
 * and the name and rule before came back (a new version). `requestId` names the System request.
 */
export const FleetModelReverted = defineAuditAction({
  action: 'shipping.fleet-model.reverted',
  targetType: FLEET_MODEL_TARGET,
  actors: ['authenticated'],
  before: MODEL_SHAPE,
  after: { ...MODEL_SHAPE, requestId: auditField.id() },
});

/** A revert put the active model of a delivery method back (`modelId` null: the default order). */
export const FleetActivationReverted = defineAuditAction({
  action: 'shipping.fleet-model.activation-reverted',
  targetType: FLEET_ASSIGNMENT_TARGET,
  targetId: auditField.enumOf(['instant', 'same-day', 'scheduled'] as const),
  actors: ['authenticated'],
  before: { modelId: auditField.optional(auditField.id()) },
  after: { modelId: auditField.optional(auditField.id()), requestId: auditField.id() },
});

/** A revert put the reliability score of a fleet back. The target is the fleet. */
export const FleetReliabilityReverted = defineAuditAction({
  action: 'shipping.fleet-reliability.reverted',
  targetType: FLEET_RELIABILITY_TARGET,
  targetId: FLEET_FIELD,
  actors: ['authenticated'],
  before: { score: auditField.optional(auditField.integer()) },
  after: { score: auditField.integer(), requestId: auditField.id() },
});

// Delivery settings (delivery models, package 4). `same_day` is `same-day` in an audit enum.

const DELIVERY_METHOD_FIELD = auditField.enumOf([
  'pickup',
  'instant',
  'same-day',
  'scheduled',
] as const);

/** What the settings of a Market are, for an audit row: ids, whole numbers and codes only. */
const SETTINGS_SHAPE = {
  enabled: auditField.listOf(DELIVERY_METHOD_FIELD, 4),
  sameDayCutoffMinutes: auditField.integer(),
  scheduledDaysAhead: auditField.integer(),
  scheduledWindowMinutes: auditField.integer(),
  readyPrepMinutes: auditField.integer(),
  marginKind: auditField.enumOf(['none', 'percent', 'fixed'] as const),
  /** Basis points for `percent`, minor units for `fixed`, 0 for `none`. */
  marginValue: auditField.integer(),
  roundingStepMinor: auditField.integer(),
  version: auditField.integer(),
} as const;

/** The audit target type of a Market's delivery settings (the id is `market`). */
export const DELIVERY_SETTINGS_TARGET = 'shipping.delivery-settings';
/** The audit target type of the methods a seller supports (the id is the seller). */
export const SELLER_DELIVERY_METHODS_TARGET = 'shipping.seller-delivery-methods';

/**
 * An admin saved the delivery settings of the Market: the methods on, the same-day cut-off, the
 * scheduled days ahead and window length, the margin and its rounding. `before` of the first save
 * is the defaults (version 0).
 */
export const DeliverySettingsChanged = defineAuditAction({
  action: 'shipping.delivery-settings.changed',
  targetType: DELIVERY_SETTINGS_TARGET,
  targetId: auditField.enumOf(['market'] as const),
  actors: ['authenticated'],
  before: SETTINGS_SHAPE,
  after: SETTINGS_SHAPE,
});

/** An admin set the delivery methods a seller does not support (empty: it supports every one). */
export const SellerDeliveryMethodsSet = defineAuditAction({
  action: 'shipping.seller-delivery-methods.set',
  targetType: SELLER_DELIVERY_METHODS_TARGET,
  actors: ['authenticated'],
  before: { unsupported: auditField.listOf(DELIVERY_METHOD_FIELD, 4) },
  after: { unsupported: auditField.listOf(DELIVERY_METHOD_FIELD, 4) },
});

/**
 * A reviewer rejected, or its author withdrew, a save of the delivery settings in Admin Inbox ›
 * System requests, and the settings before came back as a new version. `requestId` names the
 * System request, so a revert is never mistaken for an admin's own edit.
 */
export const DeliverySettingsReverted = defineAuditAction({
  action: 'shipping.delivery-settings.reverted',
  targetType: DELIVERY_SETTINGS_TARGET,
  targetId: auditField.enumOf(['market'] as const),
  actors: ['authenticated'],
  before: SETTINGS_SHAPE,
  after: { ...SETTINGS_SHAPE, requestId: auditField.id() },
});

/** A revert put the methods a seller does not support back, naming the System request. */
export const SellerDeliveryMethodsReverted = defineAuditAction({
  action: 'shipping.seller-delivery-methods.reverted',
  targetType: SELLER_DELIVERY_METHODS_TARGET,
  actors: ['authenticated'],
  before: { unsupported: auditField.listOf(DELIVERY_METHOD_FIELD, 4) },
  after: {
    unsupported: auditField.listOf(DELIVERY_METHOD_FIELD, 4),
    requestId: auditField.id(),
  },
});

/** The audit target type of a courier's invoice. */
export const COURIER_INVOICE_TARGET = 'shipping.courier-invoice';

/**
 * An admin added a fleet's invoice file (delivery cost report, phase 3). Counts only: never the
 * invoice number, an amount or anything of a line.
 */
export const CourierInvoiceAdded = defineAuditAction({
  action: 'shipping.courier-invoice.added',
  targetType: COURIER_INVOICE_TARGET,
  actors: ['authenticated'],
  after: {
    fleet: FLEET_FIELD,
    lineCount: auditField.integer(),
    undecidedCount: auditField.integer(),
    /** The admin said the fleet charged no GST: every line then holds zero. */
    noGst: auditField.boolean(),
  },
});

/** The changed lines an audit row names; a larger bulk choice is told by its counts. */
export const MAX_AUDITED_LINE_IDS = 50;

/** An admin decided on lines of a fleet's invoice, one or in bulk (ids of the first ones, counts). */
export const CourierInvoiceLinesDecided = defineAuditAction({
  action: 'shipping.courier-invoice.lines-decided',
  targetType: COURIER_INVOICE_TARGET,
  actors: ['authenticated'],
  after: {
    action: auditField.enumOf(['accept', 'dispute', 'set-kind', 'undo', 'close'] as const),
    /** With `set-kind` only. */
    kind: auditField.optional(
      auditField.enumOf(['waiting', 'return', 'cancel', 'adjustment', 'other'] as const),
    ),
    changedCount: auditField.integer(),
    skippedCount: auditField.integer(),
    undecidedCount: auditField.integer(),
    lineIds: auditField.listOf(auditField.id(), MAX_AUDITED_LINE_IDS),
  },
});

/** An admin confirmed a fleet's invoice: how many of its lines count as a cost from now on. */
export const CourierInvoiceConfirmed = defineAuditAction({
  action: 'shipping.courier-invoice.confirmed',
  targetType: COURIER_INVOICE_TARGET,
  actors: ['authenticated'],
  after: {
    lineCount: auditField.integer(),
    countedCount: auditField.integer(),
    disputedCount: auditField.integer(),
    version: auditField.integer(),
  },
});

const INVOICE_STATUS_FIELD = auditField.enumOf(['open', 'confirmed', 'voided'] as const);

/** An admin voided a fleet's invoice. The reason they wrote stays on the invoice, not here. */
export const CourierInvoiceVoided = defineAuditAction({
  action: 'shipping.courier-invoice.voided',
  targetType: COURIER_INVOICE_TARGET,
  actors: ['authenticated'],
  before: { status: INVOICE_STATUS_FIELD },
  after: { status: INVOICE_STATUS_FIELD, version: auditField.integer() },
});

/**
 * An admin entered or corrected the GST of a fleet's invoice from its paper: the figure before and
 * after in minor units of the invoice's currency (an audit `money` is above zero; a GST may be zero, or
 * below it on a credit note), on which version, and the code spent when the invoice was confirmed.
 * The reason they wrote stays on the invoice.
 */
export const CourierInvoiceGstEntered = defineAuditAction({
  action: 'shipping.courier-invoice.gst-entered',
  targetType: COURIER_INVOICE_TARGET,
  actors: ['authenticated'],
  before: { gstMinor: auditField.optional(auditField.integer()), version: auditField.integer() },
  after: {
    gstMinor: auditField.integer(),
    version: auditField.integer(),
    status: INVOICE_STATUS_FIELD,
    reasonGiven: auditField.boolean(),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/** The two-step code of a change of a limit. */
const LIMIT_APPROVED = {
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};
const DELIVERY_LIMIT_FIELD = auditField.enumOf(DELIVERY_LIMIT_NAMES);

/** An admin changed a delivery limit: `before` is the amount in force, `after` the one that starts. */
export const DeliveryLimitChanged = defineAuditAction({
  action: 'shipping.delivery-limit.change',
  targetType: 'shipping.delivery-limit',
  actors: ['authenticated'],
  before: { amount: auditField.money() },
  after: {
    setting: DELIVERY_LIMIT_FIELD,
    amount: auditField.money(),
    startsAt: auditField.instant(),
    ...LIMIT_APPROVED,
  },
});

/** An admin cancelled a change of a delivery limit before its start: `after` is the amount that stays. */
export const DeliveryLimitCancelled = defineAuditAction({
  action: 'shipping.delivery-limit.cancel',
  targetType: 'shipping.delivery-limit',
  actors: ['authenticated'],
  before: {
    setting: DELIVERY_LIMIT_FIELD,
    amount: auditField.money(),
    startsAt: auditField.instant(),
  },
  after: { amount: auditField.money(), ...LIMIT_APPROVED },
});

/** An admin found that the courier which never answered holds nothing; `before` is the forgotten try. */
export const CarrierAttemptCleared = defineAuditAction({
  action: 'shipping.carrier-attempt.clear',
  targetType: 'shipping.carrier-attempt',
  actors: ['authenticated'],
  before: { fleet: FLEET_FIELD, askedAt: auditField.instant() },
});

export const SHIPPING_AUDIT_ACTIONS = [
  CarrierAttemptCleared,
  DeliveryLimitChanged,
  DeliveryLimitCancelled,
  CourierInvoiceAdded,
  CourierInvoiceLinesDecided,
  CourierInvoiceConfirmed,
  CourierInvoiceVoided,
  CourierInvoiceGstEntered,
  DeliverySettingsChanged,
  SellerDeliveryMethodsSet,
  DeliverySettingsReverted,
  SellerDeliveryMethodsReverted,
  FleetModelReverted,
  FleetActivationReverted,
  FleetReliabilityReverted,
  FleetModelCreated,
  FleetModelEdited,
  FleetModelActivated,
  FleetReliabilitySet,
] as const;

/** A kind, a method or a fleet code as an audit enum value (`same_day` is `same-day`). */
export const auditCode = <T extends string>(code: string): T => code.replaceAll('_', '-') as T;
