import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import {
  ASSISTANT_FEATURES,
  CUTOUT_MODES,
  ENTITLEMENT_KEYS,
  WHEN_LIMIT_REACHED,
} from './entitlements';
import { SCHEDULE_OUTCOMES } from './plan-schedule';
import { SELLER_PLAN_CODES } from './plans';
import { PROGRAM_AUDIENCES, PROGRAM_STATUSES } from './programs';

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

/** The key of the actions that keep an `assistant.seller` value. */
const ASSISTANT_KEY = ['assistant.seller'] as const;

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
    entitlementKey: auditField.enumOf(ASSISTANT_KEY),
    ...ASSISTANT_SELLER_FIELDS,
    version: auditField.integer(),
  },
});

/** The fields of a `catalog.photo-studio` value as the audit row keeps them. */
const PHOTO_STUDIO_FIELDS = {
  cutoutMode: auditField.enumOf(CUTOUT_MODES),
  cutoutsPerMonth: auditField.integer(),
  whenLimitReached: auditField.enumOf(WHEN_LIMIT_REACHED),
} as const;

/**
 * A senior admin set what a plan gives for `catalog.photo-studio` (with a fresh two-step code).
 * The values before are those the plan gave until then: its row, or the plan's default while it
 * had none (`version` 1 after).
 */
export const PlanPhotoStudioChanged = defineAuditAction({
  action: 'memberships.plan-photo-studio.changed',
  targetType: PLAN_ENTITLEMENT_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: {
    cutoutMode: auditField.optional(auditField.enumOf(CUTOUT_MODES)),
    cutoutsPerMonth: auditField.optional(auditField.integer()),
    whenLimitReached: auditField.optional(auditField.enumOf(WHEN_LIMIT_REACHED)),
  },
  after: {
    plan: auditField.enumOf(SELLER_PLAN_CODES),
    ...PHOTO_STUDIO_FIELDS,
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
    entitlementKey: auditField.enumOf(ASSISTANT_KEY),
    ...ASSISTANT_SELLER_FIELDS,
    endsAt: auditField.instant(),
  },
});

/** A senior admin gave one seller its own `catalog.photo-studio` until `endsAt` (same rules). */
export const PhotoStudioOverrideGranted = defineAuditAction({
  action: 'memberships.photo-studio-override.granted',
  targetType: OVERRIDE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    ...PHOTO_STUDIO_FIELDS,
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

/** The audit target type of a program of plans; the target id is the program's id. */
export const PROGRAM_TARGET = 'memberships.program';

/** The seed moved the Market's seller plans to the plan builder (ADR-0063 decision 6). */
export const SellerPlansSeeded = defineAuditAction({
  action: 'memberships.seller-plans.seeded',
  targetType: PROGRAM_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: { plans: auditField.integer() },
});

/** Sellers' plans an admin chose were copied to the members of the program (build PR 0.2). */
export const SellerPlansMoved = defineAuditAction({
  action: 'memberships.seller-plans.moved',
  targetType: PROGRAM_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: { sellers: auditField.integer() },
});

/** The seed made the Market's buyer club, off, with a draft for each plan (build PR 0.2). */
export const BuyerClubSeeded = defineAuditAction({
  action: 'memberships.buyer-club.seeded',
  targetType: PROGRAM_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: { plans: auditField.integer() },
});

/** The audit target type of a plan; the target id is the plan's id. */
export const PLAN_TARGET = 'memberships.plan';

/**
 * The seed published a version with the values a release without plan versions had written (a
 * rolling deploy or a rollback). That release audited the admin's change itself.
 */
export const PlanVersionCaughtUp = defineAuditAction({
  action: 'memberships.plan-version.caught-up',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  after: { plan: auditField.enumOf(SELLER_PLAN_CODES), number: auditField.integer() },
});

/** An admin added a program; it is off. Its name and key are on the record itself. */
export const ProgramCreated = defineAuditAction({
  action: 'memberships.program.created',
  targetType: PROGRAM_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { audience: auditField.enumOf(PROGRAM_AUDIENCES) },
});

/** An admin added a plan, with a first draft. */
export const PlanCreated = defineAuditAction({
  action: 'memberships.plan.created',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    programId: auditField.id(),
    rank: auditField.integer(),
    copiedFrom: auditField.optional(auditField.id()),
  },
});

/** An admin saved a plan's draft; the content is in the draft, the revision says which save. */
export const PlanDraftSaved = defineAuditAction({
  action: 'memberships.plan-draft.saved',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { revision: auditField.integer() },
});

/** The audit target type of one member; the target id is the buyer's account id. */
export const MEMBER_TARGET = 'memberships.member';

/** An admin gave one buyer a plan until `endsAt` (with a fresh two-step code; the reason is on the row). */
export const MemberGranted = defineAuditAction({
  action: 'memberships.member.granted',
  targetType: MEMBER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { planId: auditField.optional(auditField.id()) },
  after: {
    programId: auditField.id(),
    planId: auditField.id(),
    endsAt: auditField.instant(),
  },
});

/** An admin stopped the program for one buyer; the reason is on the row. */
export const MemberPaused = defineAuditAction({
  action: 'memberships.member.paused',
  targetType: MEMBER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { planId: auditField.optional(auditField.id()) },
  after: { programId: auditField.id() },
});

/** An admin took a pause back (with a fresh two-step code). */
export const MemberResumed = defineAuditAction({
  action: 'memberships.member.resumed',
  targetType: MEMBER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { programId: auditField.id() },
});

/** The audit target type of a bulk move; the target id is the move's id. */
export const MOVE_TARGET = 'memberships.member-move';

/** An admin put several buyers on a plan at once, or approved another admin's request to. */
export const MembersMoved = defineAuditAction({
  action: 'memberships.members.moved',
  targetType: MOVE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    programId: auditField.id(),
    planId: auditField.id(),
    endsAt: auditField.instant(),
    members: auditField.integer(),
    requestId: auditField.optional(auditField.id()),
  },
});

/** An admin took a bulk move back; `members` counts those still on it, the others were left alone. */
export const MembersMoveUndone = defineAuditAction({
  action: 'memberships.members.move-undone',
  targetType: MOVE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { members: auditField.integer(), left: auditField.integer() },
});

/** An admin took the Members list out as a file (with a fresh two-step code). */
export const MembersExported = defineAuditAction({
  action: 'memberships.members.exported',
  targetType: 'memberships.member-export',
  targetId: auditField.enumOf(['members-export']),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx']),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['rows', 'filter']),
  },
});

/** What brought a version live. */
export const PUBLISH_ORIGINS = ['draft', 'schedule', 'return', 'review-rejected'] as const;
export type PublishOrigin = (typeof PUBLISH_ORIGINS)[number];

/**
 * A version of a plan went live: by an admin with a fresh two-step code (`draft`), by the worker at
 * the start or the return of a schedule an admin made that way, or by an admin who rejected or
 * withdrew the review of a publish (`requestId`). The reason is on the version.
 */
export const PlanVersionPublished = defineAuditAction({
  action: 'memberships.plan-version.published',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  before: { number: auditField.optional(auditField.integer()) },
  after: {
    number: auditField.integer(),
    origin: auditField.enumOf(PUBLISH_ORIGINS),
    worseForMembers: auditField.boolean(),
    appliesToMembers: auditField.boolean(),
    scheduleId: auditField.optional(auditField.id()),
    requestId: auditField.optional(auditField.id()),
  },
});

/** An admin set a time for a draft to go live (with a fresh two-step code). */
export const PlanScheduleMade = defineAuditAction({
  action: 'memberships.plan-schedule.made',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    scheduleId: auditField.id(),
    baseNumber: auditField.optional(auditField.integer()),
    startsAt: auditField.instant(),
    endsAt: auditField.optional(auditField.instant()),
    worseForMembers: auditField.boolean(),
    appliesToMembers: auditField.boolean(),
  },
});

/** A schedule closed: see the outcomes in `domain/plan-schedule.ts`. */
export const PlanScheduleClosed = defineAuditAction({
  action: 'memberships.plan-schedule.closed',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  after: {
    scheduleId: auditField.id(),
    outcome: auditField.enumOf(SCHEDULE_OUTCOMES),
    requestId: auditField.optional(auditField.id()),
  },
});

/** An admin made a draft of an older version; nothing goes live by it. */
export const PlanDraftRestored = defineAuditAction({
  action: 'memberships.plan-draft.restored',
  targetType: PLAN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { fromNumber: auditField.integer(), revision: auditField.integer() },
});

/**
 * An admin turned a program on or off (with a fresh two-step code), or rejected or withdrew the
 * review of turning it on (`requestId`).
 */
export const ProgramStatusChanged = defineAuditAction({
  action: 'memberships.program.status-changed',
  targetType: PROGRAM_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { status: auditField.enumOf(PROGRAM_STATUSES) },
  after: {
    status: auditField.enumOf(PROGRAM_STATUSES),
    version: auditField.integer(),
    requestId: auditField.optional(auditField.id()),
  },
});

export const MEMBERSHIPS_AUDIT_ACTIONS = [
  PlanEntitlementChanged,
  PlanPhotoStudioChanged,
  SellerPlanChanged,
  OverrideGranted,
  PhotoStudioOverrideGranted,
  OverrideEnded,
  SellerPlansSeeded,
  SellerPlansMoved,
  BuyerClubSeeded,
  PlanVersionCaughtUp,
  ProgramCreated,
  PlanCreated,
  PlanDraftSaved,
  MemberGranted,
  MemberPaused,
  MemberResumed,
  MembersMoved,
  MembersMoveUndone,
  MembersExported,
  PlanVersionPublished,
  PlanScheduleMade,
  PlanScheduleClosed,
  PlanDraftRestored,
  ProgramStatusChanged,
] as const;
