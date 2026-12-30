import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type { CorrectionReason } from './corrections';
import { POINTS_LIMIT_NAMES } from './points-limits';

// The audited actions of loyalty. Numbers, times and ids only: the name of the points is free text and
// is kept in its own history (`loyalty.program_names`).

const target = {
  targetType: 'loyalty.program',
  targetId: auditField.enumOf(['points-program'] as const),
  actors: ['authenticated'],
} as const;
const stepUp = { stepUpSessionId: auditField.id(), stepUpVerifiedAt: auditField.instant() };

/** An admin published the next version of the points program; `before` is the one in force then. */
export const ProgramPublished = defineAuditAction({
  action: 'loyalty.program.published',
  ...target,
  before: { version: auditField.optional(auditField.integer()) },
  after: {
    version: auditField.integer(),
    startsAt: auditField.instant(),
    /** It takes something away from buyers, who are told first. */
    worse: auditField.boolean(),
    baseRate: auditField.integer(),
    rateRows: auditField.integer(),
    rewardsOn: auditField.integer(),
    expiryMonths: auditField.integer(),
    /** Ways to earn beside purchases that are on, and the most a month for the Market and
     * for one buyer. */
    activitiesOn: auditField.integer(),
    activitiesBudget: auditField.optional(auditField.integer()),
    activitiesMonthCap: auditField.optional(auditField.integer()),
    ...stepUp,
  },
});

/** An admin took a version back before it started. */
export const ProgramChangeCancelled = defineAuditAction({
  action: 'loyalty.program.change-cancelled',
  ...target,
  after: {
    version: auditField.integer(),
    startsAt: auditField.instant(),
    worse: auditField.boolean(),
    ...stepUp,
  },
});

/** An admin gave the points another name; which one is in the history under `version`. */
export const ProgramRenamed = defineAuditAction({
  action: 'loyalty.program.renamed',
  ...target,
  after: { version: auditField.integer() },
});

/** An admin stopped turning points into rewards, or started it again (then with a two-step code). */
export const RedemptionSwitched = defineAuditAction({
  action: 'loyalty.redemption.switched',
  ...target,
  before: { on: auditField.boolean() },
  after: {
    version: auditField.integer(),
    on: auditField.boolean(),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

const REASON_CODES = [
  'missing-points',
  'wrong-points',
  'service-problem',
  'misuse',
  'other',
] as const satisfies readonly ReasonCode<CorrectionReason>[];
type ReasonCode<T extends string> = T extends `${infer A}_${infer B}`
  ? `${Lowercase<A>}-${Lowercase<B>}`
  : Lowercase<T>;
/** The reason as an audit field writes it. */
export const reasonCode = (reason: CorrectionReason) =>
  reason.toLowerCase().replace('_', '-') as (typeof REASON_CODES)[number];

/**
 * An admin gave a buyer points or took them by hand; the target is the buyer's points account. The
 * note is free text and stays on the correction. `systemRequestId`: a second admin approved it.
 */
export const PointsCorrected = defineAuditAction({
  action: 'loyalty.points.corrected',
  targetType: 'loyalty.points-account',
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { available: auditField.integer() },
  after: {
    correctionId: auditField.id(),
    points: auditField.integer(),
    available: auditField.integer(),
    reason: auditField.enumOf(REASON_CODES),
    systemRequestId: auditField.optional(auditField.id()),
    // Of an approved request the proof is on the row of the approval.
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/** An admin set from what amount owed the admins are warned; null: never. */
export const LiabilityAlertSet = defineAuditAction({
  action: 'loyalty.liability-alert.set',
  ...target,
  before: { levelMinor: auditField.optional(auditField.integer()) },
  after: { version: auditField.integer(), levelMinor: auditField.optional(auditField.integer()) },
});

/** An admin exported members; the count and how they were picked, never the filter. */
export const PointsMembersExported = defineAuditAction({
  action: 'loyalty.members.exported',
  ...target,
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['filter', 'rows'] as const),
    withNames: auditField.boolean(),
    withEmail: auditField.boolean(),
    ...stepUp,
  },
});

/** An admin set what shops pay for 100 extra points, for what they save from then on. */
export const ShopPointsPriced = defineAuditAction({
  action: 'loyalty.shop-points.priced',
  ...target,
  before: { pricePer100Minor: auditField.integer() },
  after: { version: auditField.integer(), pricePer100Minor: auditField.integer(), ...stepUp },
});

/** A shop set the extra points it gives and pays for; `products` is how many, null: all it sells. */
export const ShopPointsSet = defineAuditAction({
  action: 'loyalty.shop-points.set',
  targetType: 'loyalty.shop-points',
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { perMajor: auditField.integer() },
  after: {
    version: auditField.integer(),
    perMajor: auditField.integer(),
    products: auditField.optional(auditField.integer()),
    pricePer100Minor: auditField.integer(),
  },
});

const LIMIT_TARGET = 'loyalty.points-limit';
/** The amount of a limit: money, or a whole number of points or basis points. */
const LIMIT_VALUE = {
  money: auditField.optional(auditField.money()),
  number: auditField.optional(auditField.integer()),
};
const LIMIT_ASKED = {
  setting: auditField.enumOf(POINTS_LIMIT_NAMES),
  ...LIMIT_VALUE,
  /** Absent until a second admin approved it. */
  startsAt: auditField.optional(auditField.instant()),
};
const LIMIT_STEP_UP = {
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin asked for another amount of a limit: `before` is the amount in force. */
export const PointsLimitChanged = defineAuditAction({
  action: 'loyalty.points-limit.change',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_VALUE,
  after: {
    ...LIMIT_ASKED,
    needsApproval: auditField.boolean(),
    reasonGiven: auditField.boolean(),
    ...LIMIT_STEP_UP,
  },
});

/** A second admin approved it: it starts 72 hours later. */
export const PointsLimitApproved = defineAuditAction({
  action: 'loyalty.points-limit.approve',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_VALUE,
  after: { ...LIMIT_ASKED, requestedBy: auditField.id(), ...LIMIT_STEP_UP },
});

/** An admin cancelled a change before its start: `after` is the amount that stays. */
export const PointsLimitCancelled = defineAuditAction({
  action: 'loyalty.points-limit.cancel',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_ASKED,
  after: { ...LIMIT_VALUE, reasonGiven: auditField.boolean(), ...LIMIT_STEP_UP },
});

export const LOYALTY_AUDIT_ACTIONS = [
  ProgramPublished,
  ProgramChangeCancelled,
  ProgramRenamed,
  RedemptionSwitched,
  PointsCorrected,
  LiabilityAlertSet,
  PointsMembersExported,
  ShopPointsPriced,
  ShopPointsSet,
  PointsLimitChanged,
  PointsLimitApproved,
  PointsLimitCancelled,
] as const;
