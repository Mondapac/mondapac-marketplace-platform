import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { MAX_CATEGORY_RATES } from './rate-version';

// The audited actions of the tax rates, registered at boot with
// `registerAuditActions('tax', TAX_AUDIT_ACTIONS)`. Ids, enums, instants and whole numbers only; a rate
// is in basis points. The name of a version and the text of a reason are never written to the audit.

/** The audit target type of a rate version. */
export const TAX_RATE_VERSION_TARGET = 'tax.rate-version';

/** The rates of a version. The categories are in the alphabetical order of their codes. */
const RATES = {
  categoryRatesBps: auditField.listOf(auditField.integer(), MAX_CATEGORY_RATES),
  deliveryRateBps: auditField.integer(),
  commissionRateBps: auditField.integer(),
  defaultRateBps: auditField.integer(),
};
const DRAFT = {
  ...RATES,
  version: auditField.integer(),
  /** Null: it starts as soon as it is scheduled. */
  startsAt: auditField.optional(auditField.instant()),
};
/** Who approved with a two-step code: the admin who prepared the version, or another one. */
const APPROVED = {
  decision: auditField.enumOf(['single-admin', 'second-admin'] as const),
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin prepared a rate version. Nothing is charged by it yet. */
export const TaxRateVersionCreated = defineAuditAction({
  action: 'tax.rate-version.create',
  targetType: TAX_RATE_VERSION_TARGET,
  actors: ['authenticated'],
  after: DRAFT,
});

/** An admin changed a draft: its name, its rates or its start. */
export const TaxRateVersionUpdated = defineAuditAction({
  action: 'tax.rate-version.update',
  targetType: TAX_RATE_VERSION_TARGET,
  actors: ['authenticated'],
  before: DRAFT,
  after: DRAFT,
});

/** An admin discarded a draft. */
export const TaxRateVersionDiscarded = defineAuditAction({
  action: 'tax.rate-version.discard',
  targetType: TAX_RATE_VERSION_TARGET,
  actors: ['authenticated'],
  before: DRAFT,
});

/**
 * An admin scheduled a draft: from its start on, new orders take these rates. `before` holds the rates
 * it follows and their version; null means the built-in rates.
 */
export const TaxRateVersionScheduled = defineAuditAction({
  action: 'tax.rate-version.schedule',
  targetType: TAX_RATE_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...RATES, followedVersionId: auditField.optional(auditField.id()) },
  after: {
    ...RATES,
    version: auditField.integer(),
    startsAt: auditField.instant(),
    startsNow: auditField.boolean(),
    ...APPROVED,
  },
});

/**
 * An admin cancelled a scheduled version before its start. `before` holds what it would have charged,
 * `after` the rates that stay in force at that start instead.
 */
export const TaxRateVersionCancelled = defineAuditAction({
  action: 'tax.rate-version.cancel',
  targetType: TAX_RATE_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...RATES, startsAt: auditField.instant() },
  after: {
    ...RATES,
    version: auditField.integer(),
    followedVersionId: auditField.optional(auditField.id()),
    ...APPROVED,
  },
});

// The tax strategies of the release before (until December 2026). Nothing records these any more; the
// definitions stay so that the rows written then can still be read.

/** The audit target type of a tax strategy. */
export const TAX_STRATEGY_TARGET = 'tax.strategy';

const KIND = auditField.enumOf(['flat-rate', 'by-category'] as const);

/** An admin defined a strategy. `rateBps` is the flat rate or the default rate of the kind. */
export const TaxStrategyCreated = defineAuditAction({
  action: 'tax.strategy.create',
  targetType: TAX_STRATEGY_TARGET,
  actors: ['authenticated'],
  after: { kind: KIND, rateBps: auditField.integer(), categoryCount: auditField.integer() },
});

/** An admin changed a strategy's name or parameters. */
export const TaxStrategyUpdated = defineAuditAction({
  action: 'tax.strategy.update',
  targetType: TAX_STRATEGY_TARGET,
  actors: ['authenticated'],
  before: { kind: KIND, rateBps: auditField.integer(), categoryCount: auditField.integer() },
  after: { kind: KIND, rateBps: auditField.integer(), categoryCount: auditField.integer() },
});

/** An admin removed a strategy that was not active. */
export const TaxStrategyDeleted = defineAuditAction({
  action: 'tax.strategy.delete',
  targetType: TAX_STRATEGY_TARGET,
  actors: ['authenticated'],
  before: { kind: KIND, rateBps: auditField.integer(), categoryCount: auditField.integer() },
});

/** An admin made a strategy the Market's active one; `replacedActive` says one was active. */
export const TaxStrategyActivated = defineAuditAction({
  action: 'tax.strategy.activate',
  targetType: TAX_STRATEGY_TARGET,
  actors: ['authenticated'],
  before: { replacedActive: auditField.boolean() },
});

/** An admin put the Market back on the built-in strategy; the target is the one switched off. */
export const TaxStrategyDeactivated = defineAuditAction({
  action: 'tax.strategy.deactivate',
  targetType: TAX_STRATEGY_TARGET,
  actors: ['authenticated'],
  before: { kind: KIND, rateBps: auditField.integer(), categoryCount: auditField.integer() },
});

export const TAX_AUDIT_ACTIONS = [
  TaxRateVersionCreated,
  TaxRateVersionUpdated,
  TaxRateVersionDiscarded,
  TaxRateVersionScheduled,
  TaxRateVersionCancelled,
  TaxStrategyCreated,
  TaxStrategyUpdated,
  TaxStrategyDeleted,
  TaxStrategyActivated,
  TaxStrategyDeactivated,
] as const;
