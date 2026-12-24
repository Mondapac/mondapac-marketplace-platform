import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../platform/authz';
import {
  emptyEntitlements,
  type EntitlementGrant,
  type SellerEntitlements,
} from '../contracts/memberships.facade';
import { MEMBERSHIPS_CHANGE_STEP_UP } from '../contracts/step-up';
import {
  OverrideEnded,
  OverrideGranted,
  PhotoStudioOverrideGranted,
  PlanEntitlementChanged,
  PlanPhotoStudioChanged,
  SellerPlanChanged,
} from '../domain/audit';
import {
  ASSISTANT_FEATURES,
  ASSISTANT_LIMITS,
  CUTOUT_MODES,
  ENTITLEMENT_KEYS,
  isEntitlementKey,
  parseEntitlementValue,
  PHOTO_STUDIO_LIMITS,
  WHEN_LIMIT_REACHED,
  type AssistantSellerEntitlement,
  type EntitlementKey,
  type EntitlementValue,
  type EntitlementValues,
  type PhotoStudioEntitlement,
  type ValueIssue,
} from '../domain/entitlements';
import {
  DEFAULT_SELLER_PLAN,
  PHOTO_STUDIO_PLAN_DEFAULTS,
  SELLER_PLANS,
  sellerPlan,
  type SellerPlanCode,
} from '../domain/plans';
import { parseReason } from '../domain/reason';
import { livePlanFor, planRefOf, publishEntitlement } from './live-plans';
import type { MembershipsDependencies } from './memberships-dependencies';
import type {
  OverrideRecord,
  PlanEntitlementRecord,
  SellerPlanRecord,
} from './ports/memberships.repository';

// Membership M1 (membership plan section 9 row M1; seller assistant design section 13): what each
// seller plan of the Market gives, which plan a seller is on, admin overrides, and the single
// "what is this seller entitled to" answer. Every change is admin-only, refused in an acting-as
// session, checks the version the admin saw (a stale change is refused and spends nothing), spends
// a fresh two-step code (except ending an override) and writes the row and one audit row in one
// unit. Nothing here calls a model.

const logger = new Logger('MembershipsFlow');

export type MembershipsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly ValueIssue[] }
  /** No such seller in the Market, or no such override. */
  | { readonly code: 'memberships.not-found' }
  /** Another admin changed it first; the page reloads. */
  | { readonly code: 'memberships.conflict' }
  /** The seller already has an open override of the key: end it first. */
  | { readonly code: 'memberships.override-open' }
  /** The override has already ended (early or at its end date). */
  | { readonly code: 'memberships.override-ended' }
  /** sellers could not answer; nothing was written. */
  | { readonly code: 'memberships.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };

/** The shortest and the longest override, from the moment it is granted. */
export const OVERRIDE_MIN_HOURS = 1;
export const OVERRIDE_MAX_DAYS = 366;
/** The most open overrides Settings › Membership plans lists (the pilot is 5 to 10 sellers). */
export const OPEN_OVERRIDES_LIMIT = 200;

// ---------------------------------------------------------------------------------------------
// Views

export interface PlanEntitlementView {
  readonly entitlementKey: EntitlementKey;
  /**
   * The value of the key's shape. Null when the plan has no row for a key without a default
   * (`assistant.seller`: off), or its stored value no longer parses.
   */
  readonly value: EntitlementValue | null;
  /** True while the plan has no row and `value` is the plan's default (`catalog.photo-studio`). */
  readonly isDefault: boolean;
  /** 0 when the plan has no row: the next change sends `expectedVersion` 0. */
  readonly version: number;
  readonly updatedAt: Temporal.Instant | null;
  readonly updatedBy: Id<'Account'> | null;
}

export interface PlanView {
  readonly code: SellerPlanCode;
  readonly name: string;
  readonly isDefault: boolean;
  readonly entitlements: readonly PlanEntitlementView[];
}

export interface PlansView {
  readonly plans: readonly PlanView[];
  readonly entitlementKeys: readonly EntitlementKey[];
  readonly assistantFeatures: readonly string[];
  readonly assistantLimits: typeof ASSISTANT_LIMITS;
  readonly cutoutModes: readonly string[];
  readonly whenLimitReached: readonly string[];
  readonly photoStudioLimits: typeof PHOTO_STUDIO_LIMITS;
}

export interface OverrideView {
  readonly id: Id<'MembershipOverride'>;
  readonly sellerId: Id<'Seller'>;
  /** Null when sellers did not answer or no longer knows the seller. */
  readonly storeName: string | null;
  readonly entitlementKey: EntitlementKey;
  /** Null when the stored value no longer parses (read as no entitlement). */
  readonly value: EntitlementValue | null;
  readonly reason: string;
  readonly grantedAt: Temporal.Instant;
  readonly grantedBy: Id<'Account'>;
  readonly endsAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly version: number;
}

export interface SellerMembershipView {
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly plan: SellerPlanCode;
  /** 0 when the seller is on the default plan without a row. */
  readonly planVersion: number;
  readonly planReason: string | null;
  readonly planChangedAt: Temporal.Instant | null;
  readonly planChangedBy: Id<'Account'> | null;
  /** What the seller has now (the facade's answer). */
  readonly entitlements: SellerEntitlements;
  readonly openOverrides: readonly OverrideView[];
}

// ---------------------------------------------------------------------------------------------
// Shared helpers

const isActingAs = (context: CallContext): boolean => {
  const actor = context.actor;
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
};

/** An admin session that is not acting as someone else. */
export function adminAccountId(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  return isActingAs(context) ? null : actor.accountId;
}

const invalid = (...fields: ValueIssue[]): MembershipsFailure => ({
  code: 'validation.failed',
  fields,
});

function stepUpFailure(refusal: StepUpRefusal): MembershipsFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

const parseSellerId = (raw: unknown): Id<'Seller'> | null => {
  if (typeof raw !== 'string') return null;
  const parsed = parseId(raw);
  return parsed.ok ? (parsed.value as Id<'Seller'>) : null;
};

const parseExpectedVersion = (raw: unknown, min: number): number | null =>
  Number.isSafeInteger(raw) && (raw as number) >= min ? (raw as number) : null;

/** A stored value of `key`, or null when it no longer parses (fail closed). */
function storedValue<K extends EntitlementKey>(key: K, raw: unknown): EntitlementValues[K] | null;
function storedValue(key: string, raw: unknown): EntitlementValue | null;
function storedValue(key: string, raw: unknown): EntitlementValue | null {
  if (!isEntitlementKey(key)) return null;
  const parsed = parseEntitlementValue(key, raw);
  return parsed.ok ? parsed.value : null;
}

/** What a plan gives for a key while it has no row: a default for `catalog.photo-studio` only. */
function planDefault<K extends EntitlementKey>(
  plan: SellerPlanCode,
  key: K,
): EntitlementValues[K] | null {
  return key === 'catalog.photo-studio'
    ? (PHOTO_STUDIO_PLAN_DEFAULTS[plan] as EntitlementValues[K])
    : null;
}

const planOf = (record: SellerPlanRecord | null): SellerPlanCode =>
  sellerPlan(record?.planCode)?.code ?? DEFAULT_SELLER_PLAN;

const overrideView = (record: OverrideRecord, storeName: string | null): OverrideView => ({
  id: record.id,
  sellerId: record.sellerId,
  storeName,
  entitlementKey: record.entitlementKey as EntitlementKey,
  value: storedValue(record.entitlementKey, record.value),
  reason: record.reason,
  grantedAt: record.grantedAt,
  grantedBy: record.grantedBy,
  endsAt: record.endsAt,
  endedAt: record.endedAt,
  version: record.version,
});

/** The store names of `ids`, or an empty map when sellers does not answer (names are cosmetic). */
async function namesOf(
  deps: MembershipsDependencies,
  context: CallContext,
  ids: readonly Id<'Seller'>[],
): Promise<ReadonlyMap<Id<'Seller'>, string | null>> {
  if (ids.length === 0) return new Map();
  try {
    const names = await deps.sellers.storeNames(context, ids);
    return names === 'unavailable' ? new Map() : names;
  } catch {
    return new Map();
  }
}

/**
 * Whether the seller is known in the Market (its store name), asked before a change's unit: an
 * unknown or another Market's id is `memberships.not-found`, a sellers failure `unavailable`.
 */
async function knownSeller(
  deps: MembershipsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<Result<string, MembershipsFailure>> {
  let names;
  try {
    names = await deps.sellers.storeNames(context, [sellerId]);
  } catch {
    names = 'unavailable' as const;
  }
  if (names === 'unavailable') return err({ code: 'memberships.unavailable' });
  const name = names.get(sellerId) ?? null;
  return name === null ? err({ code: 'memberships.not-found' }) : ok(name);
}

// ---------------------------------------------------------------------------------------------
// The single entitlement answer

/**
 * What the seller has at `at` for each key, inside the caller's unit: an open override of the key
 * wins over the plan (the newest grant); else what the live version of the seller's plan gives (no
 * plan row, or a plan the Market does not have live: the default plan). A value that no longer
 * parses, or an `assistant.seller` with `enabled: false`, is no entitlement. While the Market's
 * plans are not seeded (ADR-0063 decision 6) the plan's answer is that of M1: its row for the key,
 * else its code default (`catalog.photo-studio` only).
 */
async function entitlementsAt(
  deps: MembershipsDependencies,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  at: Temporal.Instant,
): Promise<SellerEntitlements> {
  const record = await deps.memberships.sellerPlan(market, sellerId);
  const live = await livePlanFor(deps, market, record?.planCode ?? null);
  const plan = live === null ? planOf(record) : (sellerPlan(live.key)?.code ?? DEFAULT_SELLER_PLAN);
  const planValue = async <K extends EntitlementKey>(
    key: K,
  ): Promise<EntitlementValues[K] | null> => {
    if (live !== null) {
      const benefit = live.version.benefits.find((entry) => entry.key === key);
      return benefit === undefined ? null : storedValue(key, benefit.value);
    }
    const row = await deps.memberships.planEntitlement(market, plan, key);
    return row === null ? planDefault(plan, key) : storedValue(key, row.value);
  };
  const grantOf = async <K extends EntitlementKey>(
    key: K,
  ): Promise<EntitlementGrant<EntitlementValues[K]> | null> => {
    const [override] = await deps.memberships.openOverridesOf(market, sellerId, key, at);
    if (override !== undefined) {
      const value = storedValue(key, override.value);
      return value === null
        ? null
        : { value, source: { kind: 'override', endsAt: override.endsAt } };
    }
    const value = await planValue(key);
    return value === null ? null : { value, source: { kind: 'plan' } };
  };
  const assistant = await grantOf('assistant.seller');
  return {
    sellerId,
    plan,
    planRef: live === null ? null : planRefOf(deps, market, live),
    assistantSeller: assistant === null || !assistant.value.enabled ? null : assistant,
    photoStudio: await grantOf('catalog.photo-studio'),
  };
}

/**
 * The facade's answer for one seller (the caller's use case has checked who may ask). A store that
 * cannot be read answers the default plan and no entitlement, logged with a code only.
 */
export async function readEntitlements(
  deps: MembershipsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<SellerEntitlements> {
  try {
    const read = await deps.unitOfWork.run<SellerEntitlements, never>(
      context.market,
      async () => ok(await entitlementsAt(deps, context.market, sellerId, deps.clock.now())),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('unit-failed');
    return read.value;
  } catch {
    logger.warn({
      msg: 'memberships.read-fell-back-to-empty',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return emptyEntitlements(sellerId);
  }
}

// ---------------------------------------------------------------------------------------------
// Plans

/** Every registry plan with what it gives in the Market, for Settings › Membership plans. */
export async function viewPlans(
  deps: MembershipsDependencies,
  context: CallContext,
): Promise<Result<PlansView, MembershipsFailure>> {
  const read = await deps.unitOfWork.run<readonly PlanEntitlementRecord[], MembershipsFailure>(
    context.market,
    async () => ok(await deps.memberships.planEntitlements(context.market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = read.value;
  return ok({
    plans: SELLER_PLANS.map((plan) => ({
      code: plan.code,
      name: plan.name,
      isDefault: plan.isDefault,
      entitlements: ENTITLEMENT_KEYS.map((key) => {
        const row = rows.find((r) => r.planCode === plan.code && r.entitlementKey === key);
        return {
          entitlementKey: key,
          value: row === undefined ? planDefault(plan.code, key) : storedValue(key, row.value),
          isDefault: row === undefined && planDefault(plan.code, key) !== null,
          version: row?.version ?? 0,
          updatedAt: row?.updatedAt ?? null,
          updatedBy: row?.updatedBy ?? null,
        };
      }),
    })),
    entitlementKeys: ENTITLEMENT_KEYS,
    assistantFeatures: ASSISTANT_FEATURES,
    assistantLimits: ASSISTANT_LIMITS,
    cutoutModes: CUTOUT_MODES,
    whenLimitReached: WHEN_LIMIT_REACHED,
    photoStudioLimits: PHOTO_STUDIO_LIMITS,
  });
}

export interface ChangePlanEntitlementInput {
  readonly plan?: unknown;
  readonly entitlementKey?: unknown;
  readonly expectedVersion?: unknown;
  readonly value?: unknown;
}

/** The audit row of a plan's change of `next.entitlementKey`, from `row` (null: no row yet). */
function planChangeEntry(
  plan: SellerPlanCode,
  next: PlanEntitlementRecord,
  row: PlanEntitlementRecord | null,
) {
  if (next.entitlementKey === 'catalog.photo-studio') {
    const value = next.value as PhotoStudioEntitlement;
    const before =
      row === null
        ? PHOTO_STUDIO_PLAN_DEFAULTS[plan]
        : storedValue('catalog.photo-studio', row.value);
    return PlanPhotoStudioChanged.entry(next.id, {
      before: {
        cutoutMode: before?.cutoutMode ?? null,
        cutoutsPerMonth: before?.cutoutsPerMonth ?? null,
        whenLimitReached: before?.whenLimitReached ?? null,
      },
      after: { plan, ...value, version: next.version },
    });
  }
  const value = next.value as AssistantSellerEntitlement;
  const before = row === null ? null : storedValue('assistant.seller', row.value);
  return PlanEntitlementChanged.entry(next.id, {
    before: {
      enabled: before?.enabled ?? null,
      messagesPerMonth: before?.messagesPerMonth ?? null,
      filesPerMonth: before?.filesPerMonth ?? null,
      rowsPerFile: before?.rowsPerFile ?? null,
      dailySpendCapMicroUsd: before?.dailySpendCapMicroUsd ?? null,
    },
    after: { plan, entitlementKey: 'assistant.seller', ...value, version: next.version },
  });
}

/**
 * A senior admin sets what a plan gives for one key (`expectedVersion` 0 when the plan has no row
 * yet). The two-step code is spent in the unit, after the version check. The same unit publishes a
 * version of the plan with the new value, so both tables say the same; serializable, so a seed
 * running at the same time cannot miss the change.
 */
export async function changePlanEntitlement(
  deps: MembershipsDependencies,
  context: CallContext,
  input: ChangePlanEntitlementInput,
): Promise<Result<PlanEntitlementView, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const plan = sellerPlan(input?.plan);
  if (plan === null) fields.push({ path: 'plan', code: 'value' });
  const key = isEntitlementKey(input?.entitlementKey) ? input.entitlementKey : null;
  if (key === null) fields.push({ path: 'entitlementKey', code: 'value' });
  const seen = parseExpectedVersion(input?.expectedVersion, 0);
  if (seen === null) fields.push({ path: 'expectedVersion', code: 'type' });
  const parsed = key === null ? null : parseEntitlementValue(key, input?.value);
  if (parsed !== null && !parsed.ok) fields.push(...parsed.issues);
  if (fields.length > 0 || plan === null || key === null || seen === null || !parsed?.ok) {
    return err({ code: 'validation.failed', fields });
  }
  const value = parsed.value;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PlanEntitlementView, MembershipsFailure>(
    context.market,
    async () => {
      const row = await deps.memberships.planEntitlement(context.market, plan.code, key);
      if ((row?.version ?? 0) !== seen) return err({ code: 'memberships.conflict' });
      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_CHANGE_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const next: PlanEntitlementRecord = {
        id: row?.id ?? deps.ids.next<'PlanEntitlement'>(),
        planCode: plan.code,
        entitlementKey: key,
        value,
        version: seen + 1,
        updatedAt: now,
        updatedBy: adminId,
      };
      const written =
        row === null
          ? await deps.memberships.addPlanEntitlement(context.market, next)
          : await deps.memberships.changePlanEntitlement(context.market, next, seen);
      if (!written) return err({ code: 'memberships.conflict' });
      if (!(await publishEntitlement(deps, context.market, next))) {
        return err({ code: 'memberships.conflict' });
      }
      await deps.audit.record(context, planChangeEntry(plan.code, next, row));
      return ok({
        entitlementKey: key,
        value,
        isDefault: false,
        version: next.version,
        updatedAt: now,
        updatedBy: adminId,
      });
    },
    { isolation: 'serializable' },
  );
  logOutcome(context, 'change-plan-entitlement', result);
  return result;
}

// ---------------------------------------------------------------------------------------------
// One seller

/** A seller's plan, what it has now and its open overrides, for an admin. */
export async function viewSellerMembership(
  deps: MembershipsDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<SellerMembershipView, MembershipsFailure>> {
  const sellerId = parseSellerId(input?.sellerId);
  if (sellerId === null) return err(invalid({ path: 'sellerId', code: 'type' }));
  const known = await knownSeller(deps, context, sellerId);
  if (!known.ok) return known;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<
    {
      readonly plan: SellerPlanRecord | null;
      readonly entitlements: SellerEntitlements;
      readonly overrides: readonly OverrideRecord[];
    },
    MembershipsFailure
  >(
    context.market,
    async () => {
      const plan = await deps.memberships.sellerPlan(context.market, sellerId);
      const entitlements = await entitlementsAt(deps, context.market, sellerId, now);
      const overrides: OverrideRecord[] = [];
      for (const key of ENTITLEMENT_KEYS) {
        overrides.push(
          ...(await deps.memberships.openOverridesOf(context.market, sellerId, key, now)),
        );
      }
      return ok({ plan, entitlements, overrides });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { plan, entitlements, overrides } = read.value;
  return ok({
    sellerId,
    storeName: known.value,
    plan: planOf(plan),
    planVersion: plan?.version ?? 0,
    planReason: plan?.reason ?? null,
    planChangedAt: plan?.changedAt ?? null,
    planChangedBy: plan?.changedBy ?? null,
    entitlements,
    openOverrides: overrides.map((o) => overrideView(o, known.value)),
  });
}

export interface ChangeSellerPlanInput {
  readonly sellerId?: unknown;
  readonly plan?: unknown;
  readonly expectedVersion?: unknown;
  readonly reason?: unknown;
}

/**
 * A senior admin puts a seller on a plan, with a reason (`expectedVersion` 0 when the seller has
 * no row). Putting a seller on the plan it is already on is refused as `validation.failed`.
 */
export async function changeSellerPlan(
  deps: MembershipsDependencies,
  context: CallContext,
  input: ChangeSellerPlanInput,
): Promise<Result<SellerMembershipView, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const sellerId = parseSellerId(input?.sellerId);
  if (sellerId === null) fields.push({ path: 'sellerId', code: 'type' });
  const plan = sellerPlan(input?.plan);
  if (plan === null) fields.push({ path: 'plan', code: 'value' });
  const seen = parseExpectedVersion(input?.expectedVersion, 0);
  if (seen === null) fields.push({ path: 'expectedVersion', code: 'type' });
  const reason = parseReason(input?.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  if (fields.length > 0 || sellerId === null || plan === null || seen === null || reason === null) {
    return err({ code: 'validation.failed', fields });
  }
  const known = await knownSeller(deps, context, sellerId);
  if (!known.ok) {
    logOutcome(context, 'change-seller-plan', known);
    return known;
  }
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<null, MembershipsFailure>(context.market, async () => {
    const row = await deps.memberships.sellerPlan(context.market, sellerId);
    if ((row?.version ?? 0) !== seen) return err({ code: 'memberships.conflict' });
    const from = planOf(row);
    if (from === plan.code) return err(invalid({ path: 'plan', code: 'unchanged' }));
    const spent = await deps.stepUp.consume(context, MEMBERSHIPS_CHANGE_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    const next: SellerPlanRecord = {
      id: row?.id ?? deps.ids.next<'SellerPlan'>(),
      sellerId,
      planCode: plan.code,
      version: seen + 1,
      reason,
      changedAt: now,
      changedBy: adminId,
    };
    const written =
      row === null
        ? await deps.memberships.addSellerPlan(context.market, next)
        : await deps.memberships.changeSellerPlan(context.market, next, seen);
    if (!written) return err({ code: 'memberships.conflict' });
    await deps.audit.record(
      context,
      SellerPlanChanged.entry(sellerId, {
        before: { plan: from },
        after: { plan: plan.code, version: next.version },
      }),
    );
    return ok(null);
  });
  logOutcome(context, 'change-seller-plan', result);
  if (!result.ok) return result;
  return viewSellerMembership(deps, context, { sellerId });
}

// ---------------------------------------------------------------------------------------------
// Overrides

/** The Market's open overrides with each seller's store name, ending soonest first. */
export async function listOpenOverrides(
  deps: MembershipsDependencies,
  context: CallContext,
): Promise<Result<readonly OverrideView[], MembershipsFailure>> {
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly OverrideRecord[], MembershipsFailure>(
    context.market,
    async () => ok(await deps.memberships.openOverrides(context.market, now, OPEN_OVERRIDES_LIMIT)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const names = await namesOf(deps, context, [...new Set(read.value.map((o) => o.sellerId))]);
  return ok(read.value.map((o) => overrideView(o, names.get(o.sellerId) ?? null)));
}

export interface GrantOverrideInput {
  readonly sellerId?: unknown;
  readonly entitlementKey?: unknown;
  readonly value?: unknown;
  readonly endsAt?: unknown;
  readonly reason?: unknown;
}

function parseEndsAt(raw: unknown, now: Temporal.Instant): Temporal.Instant | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  let at: Temporal.Instant;
  try {
    at = Temporal.Instant.from(raw);
  } catch {
    return null;
  }
  const earliest = now.add({ hours: OVERRIDE_MIN_HOURS });
  const latest = now.add({ hours: OVERRIDE_MAX_DAYS * 24 });
  if (Temporal.Instant.compare(at, earliest) < 0 || Temporal.Instant.compare(at, latest) > 0) {
    return null;
  }
  return at;
}

/**
 * A senior admin gives one seller an entitlement until `endsAt` (1 hour to 366 days ahead), with a
 * reason. One open override per seller and key: a second is `memberships.override-open`. The unit
 * is serializable, so two admins granting at once cannot both succeed.
 */
export async function grantOverride(
  deps: MembershipsDependencies,
  context: CallContext,
  input: GrantOverrideInput,
): Promise<Result<OverrideView, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const now = deps.clock.now();
  const fields: ValueIssue[] = [];
  const sellerId = parseSellerId(input?.sellerId);
  if (sellerId === null) fields.push({ path: 'sellerId', code: 'type' });
  const key = isEntitlementKey(input?.entitlementKey) ? input.entitlementKey : null;
  if (key === null) fields.push({ path: 'entitlementKey', code: 'value' });
  const parsed = key === null ? null : parseEntitlementValue(key, input?.value);
  if (parsed !== null && !parsed.ok) fields.push(...parsed.issues);
  const endsAt = parseEndsAt(input?.endsAt, now);
  if (endsAt === null) fields.push({ path: 'endsAt', code: 'value' });
  const reason = parseReason(input?.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  if (
    fields.length > 0 ||
    sellerId === null ||
    key === null ||
    !parsed?.ok ||
    endsAt === null ||
    reason === null
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const value = parsed.value;
  const known = await knownSeller(deps, context, sellerId);
  if (!known.ok) {
    logOutcome(context, 'grant-override', known);
    return known;
  }
  const record: OverrideRecord = {
    id: deps.ids.next<'MembershipOverride'>(),
    sellerId,
    entitlementKey: key,
    value,
    reason,
    grantedAt: now,
    grantedBy: adminId,
    endsAt,
    endedAt: null,
    endedBy: null,
    version: 1,
  };
  const result = await deps.unitOfWork.run<OverrideView, MembershipsFailure>(
    context.market,
    async () => {
      const open = await deps.memberships.openOverridesOf(context.market, sellerId, key, now);
      if (open.length > 0) return err({ code: 'memberships.override-open' });
      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_CHANGE_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      await deps.memberships.addOverride(context.market, record);
      await deps.audit.record(
        context,
        key === 'catalog.photo-studio'
          ? PhotoStudioOverrideGranted.entry(record.id, {
              after: { sellerId, ...(value as PhotoStudioEntitlement), endsAt },
            })
          : OverrideGranted.entry(record.id, {
              after: {
                sellerId,
                entitlementKey: 'assistant.seller',
                ...(value as AssistantSellerEntitlement),
                endsAt,
              },
            }),
      );
      return ok(overrideView(record, known.value));
    },
    { isolation: 'serializable' },
  );
  logOutcome(context, 'grant-override', result);
  return result;
}

/**
 * An admin ends an open override before its end date (`expectedVersion` 1). No two-step code: it
 * takes access away. The seller falls back to its plan on the next request.
 */
export async function endOverride(
  deps: MembershipsDependencies,
  context: CallContext,
  input: { readonly overrideId?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<OverrideView, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const parsedId = typeof input?.overrideId === 'string' ? parseId(input.overrideId) : null;
  if (parsedId === null || !parsedId.ok) fields.push({ path: 'overrideId', code: 'type' });
  const seen = parseExpectedVersion(input?.expectedVersion, 1);
  if (seen === null) fields.push({ path: 'expectedVersion', code: 'type' });
  if (fields.length > 0 || parsedId === null || !parsedId.ok || seen === null) {
    return err({ code: 'validation.failed', fields });
  }
  const id = parsedId.value as Id<'MembershipOverride'>;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<OverrideRecord, MembershipsFailure>(
    context.market,
    async () => {
      const row = await deps.memberships.findOverride(context.market, id);
      if (row === null) return err({ code: 'memberships.not-found' });
      if (row.version !== seen) return err({ code: 'memberships.conflict' });
      if (row.endedAt !== null || Temporal.Instant.compare(row.endsAt, now) <= 0) {
        return err({ code: 'memberships.override-ended' });
      }
      const ended = await deps.memberships.endOverride(context.market, id, now, adminId);
      if (!ended) return err({ code: 'memberships.conflict' });
      await deps.audit.record(
        context,
        OverrideEnded.entry(id, {
          before: { endsAt: row.endsAt },
          after: { sellerId: row.sellerId, entitlementKey: row.entitlementKey as EntitlementKey },
        }),
      );
      return ok({ ...row, endedAt: now, endedBy: adminId, version: 2 });
    },
  );
  logOutcome(context, 'end-override', result);
  if (!result.ok) return result;
  const names = await namesOf(deps, context, [result.value.sellerId]);
  return ok(overrideView(result.value, names.get(result.value.sellerId) ?? null));
}

/** Ids and codes only: never a reason or a value. */
function logOutcome(
  context: CallContext,
  action: string,
  result: Result<unknown, MembershipsFailure>,
): void {
  logger.log({
    msg: `memberships.${action}`,
    outcome: result.ok ? 'done' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
