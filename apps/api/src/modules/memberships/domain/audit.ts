import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { ASSISTANT_FEATURES, ENTITLEMENT_KEYS } from './entitlements';
import { SELLER_PLAN_CODES } from './plans';

// The audited actions of the memberships module, registered at boot with
// `registerAuditActions('memberships', MEMBERSHIPS_AUDIT_ACTIONS)`. Values are allow-listed enums,
// integers and instants: no free text (ADR-0009); a reason is on its row, never in the audit row.

/** The fields of an `assistant.seller` value as the audit row keeps them. */
const ASSISTANT_SELLER_FIELDS = {
  enabled: auditField.boolean(),
  messagesPerMonth: auditField.integer(),
  filesPerMonth: auditField.integer(),
  rowsPerFile: auditField.integer(),
  features: auditField.listOf(auditField.enumOf(ASSISTANT_FEATURES), ASSISTANT_FEATURES.length),
  dailySpendCapMicroUsd: auditField.integer(),
} as const;

/** The audit target type of a plan's entitlement; the target id is the row's id. */
export const PLAN_ENTITLEMENT_TARGET = 'memberships.plan-entitlement';

/**
 * A senior admin set what a plan gives for an entitlement key (with a fresh two-step code). The
 * values before are absent when the plan had no row (`version` 1 after).
 */
export const PlanEntitlementChanged = defineAuditAction({
  action: 'memberships.plan-entitlement.changed',
  targetType: PLAN_ENTITLEMENT_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: {
    enabled: auditField.optional(auditField.boolean()),
    messagesPerMonth: auditField.optional(auditField.integer()),
    filesPerMonth: auditField.optional(auditField.integer()),
    rowsPerFile: auditField.optional(auditField.integer()),
    dailySpendCapMicroUsd: auditField.optional(auditField.integer()),
  },
  after: {
    plan: auditField.enumOf(SELLER_PLAN_CODES),
    entitlementKey: auditField.enumOf(ENTITLEMENT_KEYS),
    ...ASSISTANT_SELLER_FIELDS,
    version: auditField.integer(),
  },
});

/** The audit target type of a seller's plan; the target id is the seller id. */
export const SELLER_PLAN_TARGET = 'memberships.seller-plan';

/** A senior admin put a seller on a plan (with a fresh two-step code and a reason on the row). */
export const SellerPlanChanged = defineAuditAction({
  action: 'memberships.seller-plan.changed',
  targetType: SELLER_PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { plan: auditField.enumOf(SELLER_PLAN_CODES) },
  after: { plan: auditField.enumOf(SELLER_PLAN_CODES), version: auditField.integer() },
});

/** The audit target type of an override; the target id is the override's id. */
export const OVERRIDE_TARGET = 'memberships.override';

/**
 * A senior admin gave one seller an entitlement until `endsAt` (with a fresh two-step code and a
 * reason on the row): a pilot seller of the assistant, or assisted onboarding.
 */
export const OverrideGranted = defineAuditAction({
  action: 'memberships.override.granted',
  targetType: OVERRIDE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    entitlementKey: auditField.enumOf(ENTITLEMENT_KEYS),
    ...ASSISTANT_SELLER_FIELDS,
    endsAt: auditField.instant(),
  },
});

/** An admin ended an override before its end date. */
export const OverrideEnded = defineAuditAction({
  action: 'memberships.override.ended',
  targetType: OVERRIDE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { endsAt: auditField.instant() },
  after: { sellerId: auditField.id(), entitlementKey: auditField.enumOf(ENTITLEMENT_KEYS) },
});

export const MEMBERSHIPS_AUDIT_ACTIONS = [
  PlanEntitlementChanged,
  SellerPlanChanged,
  OverrideGranted,
  OverrideEnded,
] as const;
