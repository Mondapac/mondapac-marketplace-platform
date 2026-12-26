import { auditField, defineAuditAction } from '@mondapac/shared-kernel';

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

export const LOYALTY_AUDIT_ACTIONS = [
  ProgramPublished,
  ProgramChangeCancelled,
  ProgramRenamed,
  RedemptionSwitched,
] as const;
