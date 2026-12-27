import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { ADVISER_TOPICS } from './adviser-topic';
import { ADVISER_VERDICTS } from './adviser-answer';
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

/** The audit target types of the tax adviser's answers and of their letters. */
export const TAX_ADVISER_ANSWER_TARGET = 'tax.adviser-answer';
export const TAX_ADVISER_LETTER_TARGET = 'tax.adviser-letter';

/** Never the adviser's name or number, the text of the answer or of a reason. */
const ANSWER = {
  topic: auditField.enumOf(ADVISER_TOPICS),
  verdict: auditField.enumOf(ADVISER_VERDICTS),
  letterId: auditField.optional(auditField.id()),
  version: auditField.integer(),
};
/** The topic around the change: whether it is open, and by which answer. */
const TOPIC = {
  topicOpen: auditField.boolean(),
  inForceAnswerId: auditField.optional(auditField.id()),
};
const LETTER = {
  fileType: auditField.enumOf(['pdf', 'jpeg'] as const),
  byteSize: auditField.integer(),
};

/** An admin prepared an answer of the tax adviser. No topic changes by it. */
export const TaxAdviserAnswerCreated = defineAuditAction({
  action: 'tax.adviser-answer.create',
  targetType: TAX_ADVISER_ANSWER_TARGET,
  actors: ['authenticated'],
  after: ANSWER,
});

/** An admin discarded a prepared answer. */
export const TaxAdviserAnswerDiscarded = defineAuditAction({
  action: 'tax.adviser-answer.discard',
  targetType: TAX_ADVISER_ANSWER_TARGET,
  actors: ['authenticated'],
  before: ANSWER,
});

/** An admin recorded a prepared answer: the topic opens, stays open or closes by its verdict. */
export const TaxAdviserAnswerRecorded = defineAuditAction({
  action: 'tax.adviser-answer.record',
  targetType: TAX_ADVISER_ANSWER_TARGET,
  actors: ['authenticated'],
  before: TOPIC,
  after: { ...ANSWER, ...TOPIC, ...APPROVED },
});

/** An admin withdrew a recorded answer: the topic closes. */
export const TaxAdviserAnswerWithdrawn = defineAuditAction({
  action: 'tax.adviser-answer.withdraw',
  targetType: TAX_ADVISER_ANSWER_TARGET,
  actors: ['authenticated'],
  before: { ...ANSWER, ...TOPIC },
  after: { version: auditField.integer(), ...TOPIC, ...APPROVED },
});

/** An admin uploaded a letter of the adviser; an answer may name it. */
export const TaxAdviserLetterUploaded = defineAuditAction({
  action: 'tax.adviser-letter.upload',
  targetType: TAX_ADVISER_LETTER_TARGET,
  actors: ['authenticated'],
  after: LETTER,
});

/** An admin downloaded a letter; written before the bytes are sent. */
export const TaxAdviserLetterDownloaded = defineAuditAction({
  action: 'tax.adviser-letter.download',
  targetType: TAX_ADVISER_LETTER_TARGET,
  actors: ['authenticated'],
  after: LETTER,
});

/** The audit target type of a period of Mondapac's own registration. */
export const TAX_OWN_REGISTRATION_TARGET = 'tax.own-registration';

const OWN_PERIOD = {
  registered: auditField.boolean(),
  startsAt: auditField.instant(),
  /** The period it corrects. */
  replacesId: auditField.optional(auditField.id()),
  ordersAffected: auditField.integer(),
  version: auditField.integer(),
};
/** Mondapac's status at that moment, and the period that says so. */
const OWN_STATUS = {
  ownStatus: auditField.enumOf(['unknown', 'registered', 'not-registered'] as const),
  inForcePeriodId: auditField.optional(auditField.id()),
};

/** An admin prepared a period of Mondapac's own registration. The status does not change by it. */
export const TaxOwnRegistrationCreated = defineAuditAction({
  action: 'tax.own-registration.create',
  targetType: TAX_OWN_REGISTRATION_TARGET,
  actors: ['authenticated'],
  after: OWN_PERIOD,
});

/** An admin discarded a prepared period. */
export const TaxOwnRegistrationDiscarded = defineAuditAction({
  action: 'tax.own-registration.discard',
  targetType: TAX_OWN_REGISTRATION_TARGET,
  actors: ['authenticated'],
  before: OWN_PERIOD,
});

/** An admin recorded a prepared period: new orders take the status from its start on. */
export const TaxOwnRegistrationRecorded = defineAuditAction({
  action: 'tax.own-registration.record',
  targetType: TAX_OWN_REGISTRATION_TARGET,
  actors: ['authenticated'],
  before: {
    ...OWN_STATUS,
    replacedRegistered: auditField.optional(auditField.boolean()),
    replacedStartsAt: auditField.optional(auditField.instant()),
  },
  after: { ...OWN_PERIOD, ...OWN_STATUS, ...APPROVED },
});

/** An admin withdrew the last recorded period: the one before it holds again. */
export const TaxOwnRegistrationWithdrawn = defineAuditAction({
  action: 'tax.own-registration.withdraw',
  targetType: TAX_OWN_REGISTRATION_TARGET,
  actors: ['authenticated'],
  before: { ...OWN_PERIOD, ...OWN_STATUS },
  after: {
    version: auditField.integer(),
    ordersAffected: auditField.integer(),
    ...OWN_STATUS,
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
  TaxAdviserAnswerCreated,
  TaxAdviserAnswerDiscarded,
  TaxAdviserAnswerRecorded,
  TaxAdviserAnswerWithdrawn,
  TaxAdviserLetterUploaded,
  TaxAdviserLetterDownloaded,
  TaxOwnRegistrationCreated,
  TaxOwnRegistrationDiscarded,
  TaxOwnRegistrationRecorded,
  TaxOwnRegistrationWithdrawn,
  TaxStrategyCreated,
  TaxStrategyUpdated,
  TaxStrategyDeleted,
  TaxStrategyActivated,
  TaxStrategyDeactivated,
] as const;
