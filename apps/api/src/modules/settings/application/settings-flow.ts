import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry } from '@mondapac/shared-kernel';
import {
  AdminAlertsUrgentChanged,
  AiCapChanged,
  AiInHouseModelChanged,
  AiModelsChanged,
  type AI_IN_HOUSE_MODEL_TARGET_IDS,
  type AI_CAP_TARGET_IDS,
  type AI_MODEL_TARGET_IDS,
  MarketNumberSettingChanged,
  MarketTextSettingChanged,
  MarketSettingChanged,
  MonthlyRevenueTargetChanged,
  OrderAcceptanceBusinessDaysChanged,
  OrderAcceptanceHoursChanged,
  ReviewsTeamGroupChanged,
  StoreHoursBusyStepsChanged,
  type NUMBER_SETTING_TARGET_IDS,
  type TEXT_SETTING_TARGET_IDS,
  type SETTING_TARGET_IDS,
} from '../domain/audit';
import {
  ADMIN_ALERTS_URGENT_CODE,
  adminAlertKindsOf,
  AGENTS_CODE_MAX_TTL_CODE,
  AGENTS_CODE_TTL_CODE,
  AGENTS_CODES,
  AGENTS_CONVERSATION_WRITES_CODE,
  AGENTS_DEFAULT_RATE_CODE,
  AGENTS_MAX_RATE_CODE,
  AGENTS_NEGATIVE_ALERT_MONTHS_CODE,
  AGENTS_REFERRAL_BACKDATE_CODE,
  AGENTS_STATEMENT_MIN_AMOUNT_CODE,
  acceptedValue,
  AI_CAP_CODES,
  AI_GATEWAY_CODES,
  AI_IN_HOUSE_CODES,
  AI_IN_HOUSE_MODEL_CODES,
  AI_MODEL_CODES,
  AI_MODEL_TASKS,
  AI_MODELS_NONE,
  aiInHouseModelCode,
  aiInHouseRolloutCode,
  aiInHouseShadowCode,
  aiInHouseStageCode,
  AI_MODEL_LIST_CODES,
  AI_SAVER_CODES,
  capOf,
  familiesOf,
  findDefinition,
  loosensAi,
  MONTHLY_REVENUE_TARGET_CODE,
  SOCIAL_NONE,
  TEXT_VALUE_CODES,
  FOOD_TEXT_CODES,
  SIGN_IN_METHOD_CODES,
  ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE,
  ORDER_ACCEPTANCE_CLOSES_CODE,
  ORDER_ACCEPTANCE_OPENS_CODE,
  ORDER_ACCEPTANCE_STORE_HOURS_CODE,
  STORE_HOURS_BUSY_STEPS_CODE,
  STORE_HOURS_PERIODS_PER_DAY_CODE,
  STORE_HOURS_SPECIAL_DAYS_CODE,
  busyStepsOf,
  tooManySpecialPeriods,
  COURIER_SWITCH_CODES,
  MAIL_SENDING_CODE,
  SELLER_REGISTER_LOOKUP_CODE,
  SELLER_REMINDERS_CODE,
  SELLER_SIGN_UP_CODE,
  SETTING_DEFINITIONS,
  TAX_CONTROL_CODES,
  targetOf,
  AI_DESCRIPTION_WRITER_CODE,
  OFFER_REVIEW_CODES,
  OFFER_REVIEW_EMERGENCY_STOP_CODE,
  REVIEWS_EMERGENCY_STOP_CODE,
  REVIEWS_PUBLISH_MODE_CODE,
  REVIEWS_STATUS_CODE,
  REVIEWS_TEAM_GROUP_CODE,
  REVIEWS_TEAM_GROUP_NONE,
  type SettingDefinition,
} from '../domain/definitions';
import type { StepUpRefusal } from '../../../platform/authz';
import type { RecordedRequest } from '../../system-requests';
import type { SettingsLockedPage } from './ports/market-setting.repository';
import type { SettingsDependencies } from './settings-dependencies';

/** The subject kind of a Market setting in the System requests queue (area marketplace). */
export const SETTING_SUBJECT_KIND = 'settings.market-setting';
/** The review area every Market setting belongs to. */
export const SETTINGS_REVIEW_AREA = 'marketplace';
/**
 * The AI settings are reviewed at high risk (one at a time, with the reviewer's step-up), and a
 * revert never switches the AI writer back on: an operator's "off" stands until someone with the
 * AI setting's own key switches it on (ADR-0019 R8; Hassan, PR #912).
 */
const AI_CODES: ReadonlySet<string> = new Set([AI_DESCRIPTION_WRITER_CODE]);
/**
 * Reviewed at high risk too: one change can take every Offer past the admin, badges included
 * (Hassan, PR #1329).
 */
const HIGH_RISK_CODES: ReadonlySet<string> = new Set([
  ...AI_CODES,
  ...AI_GATEWAY_CODES,
  ...AI_MODEL_CODES,
  ...AI_IN_HOUSE_CODES,
  ...OFFER_REVIEW_CODES,
  OFFER_REVIEW_EMERGENCY_STOP_CODE,
  // A way into buyers' accounts.
  ...SIGN_IN_METHOD_CODES,
  // Buyer reviews (proposal section 2, risk high): who sees reviews, the stop, the publish mode.
  REVIEWS_STATUS_CODE,
  REVIEWS_EMERGENCY_STOP_CODE,
  REVIEWS_PUBLISH_MODE_CODE,
  // Who meets reviews while the status is internal.
  REVIEWS_TEAM_GROUP_CODE,
  // Agents (ADR-0045 decision 9): the module and payout switches, the rates and the money values
  // (Hassan, PR 1885 finding 1).
  ...AGENTS_CODES,
  // Changes how the time to accept and to be ready runs for every store of the Market (ADR-0064).
  ORDER_ACCEPTANCE_STORE_HOURS_CODE,
  // Opening it lets anyone create a seller account in the Market.
  SELLER_SIGN_UP_CODE,
  // On, the courier books real deliveries that cost money.
  ...COURIER_SWITCH_CODES,
]);

/**
 * The Agents numbers whose higher value is the looser one (more money, longer codes, more
 * backdate, more messages, a later alert); for the minimum amount the lower value is looser. The
 * closing and payout days are neither.
 */
const AGENTS_HIGHER_IS_LOOSER: ReadonlySet<string> = new Set([
  AGENTS_DEFAULT_RATE_CODE,
  AGENTS_MAX_RATE_CODE,
  AGENTS_CODE_TTL_CODE,
  AGENTS_CODE_MAX_TTL_CODE,
  AGENTS_REFERRAL_BACKDATE_CODE,
  AGENTS_NEGATIVE_ALERT_MONTHS_CODE,
  AGENTS_CONVERSATION_WRITES_CODE,
]);

/**
 * Whether restoring `restore` over `current` loosens an Agents setting: a switch going on, a
 * number moving to its looser side. A revert never does that: it needs `settings.agents.manage`
 * and a fresh two-step code (Hassan, PR 1885 finding 1); tightening goes ahead.
 */
export function loosensAgents(code: string, current: string, restore: string): boolean {
  if (!AGENTS_CODES.includes(code)) return false;
  const definition = findDefinition(code)!;
  if (definition.integer === undefined) return restore === 'on' && current !== 'on';
  if (AGENTS_HIGHER_IS_LOOSER.has(code)) return Number(restore) > Number(current);
  if (code === AGENTS_STATEMENT_MIN_AMOUNT_CODE) return Number(restore) < Number(current);
  return false;
}

/**
 * The value in force while a Market has no row of a setting, when it is the Market's own (Market
 * config's initial value, the reviews numbers) rather than the definition's; undefined: the
 * definition's default.
 */
export type DefaultOf = (code: string) => string | undefined;

const defaultValueOf = (definition: SettingDefinition, defaultOf?: DefaultOf): string =>
  defaultOf?.(definition.code) ?? definition.defaultValue;

// Admin-editable Market settings (ADR-0026). A change is refused in an acting-as session, checks
// the version the admin saw (a stale edit is refused), writes the value and a history row in one
// unit, and is audited. Asking for the value already in force changes nothing.

const logger = new Logger('SettingsFlow');

type ChoiceValue = Parameters<typeof MarketSettingChanged.entry>[1]['before']['value'];

/**
 * The audit row of one change: a choice's values, a whole number setting's numbers, or the
 * monthly revenue target's amounts. Exported for the guard test that builds it for every
 * definition against the audit catalogue.
 */
export function changeEntry(
  definition: SettingDefinition,
  was: string,
  next: string,
  version: number,
): AuditEntry {
  if (definition.code === MONTHLY_REVENUE_TARGET_CODE) {
    return MonthlyRevenueTargetChanged.entry('monthly-revenue-target', {
      before: { target: targetOf(was) },
      after: { target: targetOf(next), version },
    });
  }
  if (TEXT_VALUE_CODES.includes(definition.code) || FOOD_TEXT_CODES.includes(definition.code)) {
    // A footer link, a business detail or a buyer food text: audited as set or not set, never as the text.
    const set = (value: string): boolean => value !== SOCIAL_NONE;
    return MarketTextSettingChanged.entry(
      definition.code as (typeof TEXT_SETTING_TARGET_IDS)[number],
      { before: { set: set(was) }, after: { set: set(next), version } },
    );
  }
  if (definition.code === REVIEWS_TEAM_GROUP_CODE) {
    // A group id, not a choice: the ids before and after (null: none). A stored value the
    // definition does not allow is enforced as none.
    const groupOf = (value: string | null): Id<'CustomerGroup'> | null =>
      value === null || value === REVIEWS_TEAM_GROUP_NONE ? null : (value as Id<'CustomerGroup'>);
    return ReviewsTeamGroupChanged.entry('reviews-team-group', {
      before: { groupId: groupOf(acceptedValue(definition, was)) },
      after: { groupId: groupOf(next), version },
    });
  }
  if (definition.code === ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE) {
    // The weekdays as numbers, not the stored text (no free text in an audit row). A stored value
    // the definition does not allow is audited as the default it stands for.
    const daysOf = (value: string): number[] => value.split(',').map(Number);
    const before = acceptedValue(definition, was) ?? definition.defaultValue;
    return OrderAcceptanceBusinessDaysChanged.entry(ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE, {
      before: { days: daysOf(before) },
      after: { days: daysOf(next), version },
    });
  }
  if (definition.code === STORE_HOURS_BUSY_STEPS_CODE) {
    const before = acceptedValue(definition, was) ?? definition.defaultValue;
    return StoreHoursBusyStepsChanged.entry(STORE_HOURS_BUSY_STEPS_CODE, {
      before: { minutes: busyStepsOf(before) },
      after: { minutes: busyStepsOf(next), version },
    });
  }
  if (definition.code === ADMIN_ALERTS_URGENT_CODE) {
    // Notice kinds, not the stored text; a stored value not allowed is audited as the default.
    const kindsOf = (value: string) =>
      adminAlertKindsOf(value) ?? adminAlertKindsOf(definition.defaultValue)!;
    return AdminAlertsUrgentChanged.entry(ADMIN_ALERTS_URGENT_CODE, {
      before: { kinds: kindsOf(was) },
      after: { kinds: kindsOf(next), version },
    });
  }
  if (
    definition.code === ORDER_ACCEPTANCE_OPENS_CODE ||
    definition.code === ORDER_ACCEPTANCE_CLOSES_CODE
  ) {
    // A local time as minutes after midnight (09:00 is 540).
    const minuteOf = (value: string): number => {
      const [hours, minutes] = value.split(':').map(Number);
      return hours! * 60 + minutes!;
    };
    const before = acceptedValue(definition, was) ?? definition.defaultValue;
    return OrderAcceptanceHoursChanged.entry(definition.code, {
      before: { minuteOfDay: minuteOf(before) },
      after: { minuteOfDay: minuteOf(next), version },
    });
  }
  if (AI_CAP_CODES.includes(definition.code)) {
    // A stored value outside the definition is enforced as the safe value (0): audit that, and log
    // it, so a change away from it reads as the loosening it is (Hassan, PR 1362 finding 2).
    const inForce = acceptedValue(definition, was);
    if (inForce === null)
      logger.error({ msg: 'settings.stored-value-invalid', code: definition.code });
    return AiCapChanged.entry(definition.code as (typeof AI_CAP_TARGET_IDS)[number], {
      before: { microUsd: capOf(inForce ?? definition.safeValue) },
      after: { microUsd: capOf(next), version },
    });
  }
  if (AI_IN_HOUSE_MODEL_CODES.includes(definition.code)) {
    const before = familiesOf(acceptedValue(definition, was) ?? definition.safeValue);
    const after = familiesOf(next);
    return AiInHouseModelChanged.entry(
      definition.code as (typeof AI_IN_HOUSE_MODEL_TARGET_IDS)[number],
      {
        before: { models: before.length },
        after: {
          models: after.length,
          versionChanged: before.length === 1 && after.length === 1 && before[0] !== after[0],
          version,
        },
      },
    );
  }
  if (AI_MODEL_LIST_CODES.includes(definition.code) || AI_SAVER_CODES.includes(definition.code)) {
    // The families are on the history row; the audit row counts them (no free text, ADR-0009).
    return AiModelsChanged.entry(definition.code as (typeof AI_MODEL_TARGET_IDS)[number], {
      before: { models: familiesOf(acceptedValue(definition, was) ?? definition.safeValue).length },
      after: { models: familiesOf(next).length, version },
    });
  }
  if (definition.integer !== undefined) {
    // A stored value outside the definition (a row changed by hand) is audited as the default it
    // stands for, and logged, so the page can still be saved over it.
    const before = acceptedValue(definition, was);
    if (before === null) {
      logger.error({ msg: 'settings.stored-value-invalid', code: definition.code });
    }
    // An in-house share or rollback limit is enforced as its safe value (the tightest) when the
    // stored one is not allowed, as loosensInHouse reads it: audit that (Mohammad, G6b review 2).
    const fallback = AI_IN_HOUSE_CODES.includes(definition.code)
      ? definition.safeValue
      : definition.defaultValue;
    return MarketNumberSettingChanged.entry(
      definition.code as (typeof NUMBER_SETTING_TARGET_IDS)[number],
      {
        before: { value: Number(before ?? fallback) },
        after: { value: Number(next), version },
      },
    );
  }
  // A stored value the definition no longer allows is enforced as the safe value: audit that.
  const enforced = acceptedValue(definition, was) ?? definition.safeValue;
  return MarketSettingChanged.entry(definition.code as (typeof SETTING_TARGET_IDS)[number], {
    before: { value: enforced as ChoiceValue },
    after: { value: next as ChoiceValue, version },
  });
}

/** A note as the history keeps it: trimmed, 1 to 500 characters, else none. */
function noteOf(note: unknown): string | null {
  const text = typeof note === 'string' ? note.trim() : '';
  return text.length === 0 || text.length > 500 ? null : text;
}

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

export type SettingsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** Another admin changed the setting first; the screen reloads and tries again. */
  | { readonly code: 'settings.conflict' }
  /** The change needs a fresh two-step code of this admin; the panel asks for one and repeats. */
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };

export interface SettingView {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force. */
  readonly version: number;
  readonly updatedAt: Temporal.Instant | null;
  /**
   * Whether a change is reviewed in the Market (Admin Inbox › System requests) and at which
   * risk: the page asks for a note on save only when it is.
   */
  readonly review: SettingsReview;
}

/** Whether a change of these settings is reviewed in the Market (the page then asks for a note). */
export interface SettingsReview {
  readonly reviewed: boolean;
  readonly risk: 'low' | 'medium' | 'high';
}

/** A change's answer: the value in force and the review request it opened, if any. */
export interface SettingChangeView extends SettingView {
  readonly request: Pick<RecordedRequest, 'id' | 'number'> | null;
}

/** The review policy of the settings area, for the page (the area's default on a failure). */
export async function settingsReview(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<SettingsReview> {
  const policy = await deps.review.areaPolicy(context, SETTINGS_REVIEW_AREA);
  return { reviewed: policy.enabled, risk: policy.risk };
}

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

/** The named settings of the Market with the value in force (the caller holds their view key). */
export async function viewSettings(
  deps: SettingsDependencies,
  context: CallContext,
  codes: readonly string[],
  defaultOf?: DefaultOf,
): Promise<Result<readonly SettingView[], SettingsFailure>> {
  // Its own read-only unit, before this one (units do not nest).
  const review = await settingsReview(deps, context);
  return deps.unitOfWork.run<readonly SettingView[], SettingsFailure>(
    context.market,
    async () => {
      const rows = await deps.settings.list(context.market);
      return ok(
        SETTING_DEFINITIONS.filter((definition) => codes.includes(definition.code)).map(
          (definition) => {
            const row = rows.find((candidate) => candidate.code === definition.code);
            return {
              code: definition.code,
              value: row?.value ?? defaultValueOf(definition, defaultOf),
              version: row?.version ?? 0,
              updatedAt: row?.updatedAt ?? null,
              review,
            };
          },
        ),
      );
    },
    { readOnly: true },
  );
}

/**
 * A read that fell back to the safe value is logged with the setting and the reason, never the
 * error text (it can carry connection details). Operators alert on this message: a store that
 * keeps failing silently turns every list in both panels to Previous and next.
 */
function logReadFailure(context: CallContext, code: string, reason: string): void {
  logger.warn({
    msg: 'settings.read-fell-back-to-safe-value',
    code,
    reason,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * One setting's value for a panel to read. A store that cannot be read answers the setting's safe
 * value, never an error and never another Market's value.
 */
export async function readSettingValue(
  deps: SettingsDependencies,
  context: CallContext,
  code: string,
  options: { readonly strict?: boolean } = {},
): Promise<string | null> {
  const definition = findDefinition(code);
  if (definition === null) return null;
  // `strict`: a caller that must not act on a guess (the Offer queue alert) gets null, not the safe value.
  const fallback = options.strict === true ? null : definition.safeValue;
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => ok(await deps.settings.find(context.market, code)),
      { readOnly: true },
    );
    if (!read.ok) {
      logReadFailure(context, definition.code, 'unit-failed');
      return fallback;
    }
    const stored = read.value?.value;
    if (stored === undefined) return definition.defaultValue;
    // A stored value the definition no longer allows (bounds narrowed, a row changed by hand) is
    // never passed on: the safe value instead (Hassan, PR #1329).
    if (acceptedValue(definition, stored) === null) {
      logReadFailure(context, definition.code, 'stored-value-invalid');
      return fallback;
    }
    return stored;
  } catch {
    // An unreadable store is not the Market's choice: answer the safe value (ADR-0026 decision 5).
    logReadFailure(context, definition.code, 'store-unreadable');
    return fallback;
  }
}

/**
 * The stored rows of `codes` in one read-only unit, as `code -> value`: a code with no row is left
 * out (the caller uses its own initial value), and a stored value the definition no longer allows
 * is the safe value (its code is added to `invalid` when given), or with `strict` the whole read is
 * null. Null when the store cannot be read:
 * the caller then acts on no guess.
 */
export async function readStoredSettings(
  deps: SettingsDependencies,
  context: CallContext,
  codes: readonly string[],
  options: { readonly strict?: boolean; readonly invalid?: Set<string> } = {},
): Promise<Readonly<Record<string, string>> | null> {
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => ok(await deps.settings.list(context.market)),
      { readOnly: true },
    );
    if (!read.ok) {
      logReadFailure(context, codes[0] ?? '', 'unit-failed');
      return null;
    }
    const wanted = new Set(codes);
    const values: Record<string, string> = {};
    for (const row of read.value) {
      if (!wanted.has(row.code)) continue;
      const definition = findDefinition(row.code);
      if (definition === null) continue;
      if (acceptedValue(definition, row.value) === null) {
        logReadFailure(context, definition.code, 'stored-value-invalid');
        if (options.strict === true) return null;
        options.invalid?.add(row.code);
        values[row.code] = definition.safeValue;
      } else {
        values[row.code] = row.value;
      }
    }
    return Object.freeze(values);
  } catch {
    logReadFailure(context, codes[0] ?? '', 'store-unreadable');
    return null;
  }
}

/** One requested change, before it is checked against its definition. */
export interface SettingChangeInput {
  readonly code?: unknown;
  readonly value?: unknown;
  readonly expectedVersion?: unknown;
}

type Checked = {
  readonly definition: SettingDefinition;
  readonly next: string;
  readonly seen: number;
};

/** One change checked against its definition and the codes the caller's key covers. */
function checkChange(
  allowedCodes: readonly string[],
  input: SettingChangeInput,
  prefix: string,
): Checked | FieldIssue[] {
  const definition =
    typeof input?.code === 'string' && allowedCodes.includes(input.code)
      ? findDefinition(input.code)
      : null;
  if (definition === null) return [{ path: `${prefix}code`, code: 'value' }];
  const fields: FieldIssue[] = [];
  const next = acceptedValue(definition, input.value);
  if (next === null) fields.push({ path: `${prefix}value`, code: 'value' });
  const { expectedVersion } = input;
  if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0) {
    fields.push({ path: `${prefix}expectedVersion`, code: 'type' });
  }
  if (fields.length > 0 || next === null) return fields;
  return { definition, next, seen: expectedVersion as number };
}

/**
 * One checked change inside the caller's open unit: the version check, the value and its history
 * row, the audit row and the review request. A conflict or a refused review is an error, which
 * rolls the whole unit back.
 */
async function applyChecked(
  deps: SettingsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  { definition, next, seen }: Checked,
  now: Temporal.Instant,
  reviewPolicy: SettingsReview,
  note: unknown,
  defaultOf?: DefaultOf,
): Promise<Result<SettingChangeView, SettingsFailure>> {
  const before = await deps.settings.find(context.market, definition.code);
  const currentVersion = before?.version ?? 0;
  if (currentVersion !== seen) return err({ code: 'settings.conflict' });
  const was = before?.value ?? defaultValueOf(definition, defaultOf);
  if (was === next) {
    return ok({
      code: definition.code,
      value: was,
      version: currentVersion,
      updatedAt: before?.updatedAt ?? null,
      review: reviewPolicy,
      request: null,
    });
  }
  const version = currentVersion + 1;
  const applied = await deps.settings.apply(context.market, {
    code: definition.code,
    value: next,
    previousValue: before?.value ?? null,
    version,
    changedAt: now,
    changedBy: adminId,
    note: noteOf(note),
  });
  if (!applied) return err({ code: 'settings.conflict' });
  await deps.audit.record(context, changeEntry(definition, was, next, version));
  // The change is live; its review opens in the same unit (a refusal rolls the change back).
  const review = await deps.review.openReview(context, {
    area: SETTINGS_REVIEW_AREA,
    subjectKind: SETTING_SUBJECT_KIND,
    subjectRef: definition.code,
    before: { value: was },
    after: { value: next },
    note,
    ...(HIGH_RISK_CODES.has(definition.code) ? { risk: 'high' as const } : {}),
  });
  if (!review.ok) return err(review.error);
  return ok({
    code: definition.code,
    value: next,
    version,
    updatedAt: now,
    review: reviewPolicy,
    request: review.value === null ? null : { id: review.value.id, number: review.value.number },
  });
}

export async function changeSetting(
  deps: SettingsDependencies,
  context: CallContext,
  /** The one setting the caller's manage key covers; any other code is a validation failure. */
  allowedCode: string,
  input: SettingChangeInput & {
    /** The admin's note for the reviewer; needed only where the area is reviewed. */
    readonly note?: unknown;
  },
  /**
   * The admin step-up action whose fresh proof the change spends in its unit, after the version
   * check; with `when`, only when the change meets it (the AI writer switched on, G4d3).
   */
  stepUp?: StepUpRule,
): Promise<Result<SettingChangeView, SettingsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const checked = checkChange([allowedCode], input, '');
  if (Array.isArray(checked)) return err({ code: 'validation.failed', fields: checked });
  const now = deps.clock.now();
  const reviewPolicy = await settingsReview(deps, context);
  return deps.unitOfWork.run<SettingChangeView, SettingsFailure>(context.market, async () => {
    if (stepUp !== undefined) {
      const row = await deps.settings.find(context.market, checked.definition.code);
      // A stale version spends no proof (applyChecked answers the conflict).
      if ((row?.version ?? 0) === checked.seen) {
        const was = row?.value ?? checked.definition.defaultValue;
        if (stepUp.when === undefined || stepUp.when(checked.definition.code, was, checked.next)) {
          const spent = await deps.stepUp.consume(context, stepUp.action);
          if (!spent.ok) return err(stepUpFailure(spent.error));
        }
      }
    }
    return applyChecked(deps, context, adminId, checked, now, reviewPolicy, input.note);
  });
}

/**
 * Several settings of one page changed together, all or nothing: each with the version the admin
 * saw, in one unit. A stale version of any of them is a conflict and nothing is saved. Each change
 * keeps its own history row, audit row and review request (so a reviewer can reject one of them).
 */
export async function changeSettings(
  deps: SettingsDependencies,
  context: CallContext,
  /** The settings the caller's manage key covers; any other code is a validation failure. */
  allowedCodes: readonly string[],
  input: { readonly changes?: unknown; readonly note?: unknown },
  /**
   * The admin step-up action whose fresh proof the change spends in its unit, if any; with `when`,
   * only when one of the changes meets it (the value in force and the value asked for).
   */
  stepUp?: StepUpRule,
  /**
   * A check of the page as it would stand after the changes (every code of `allowedCodes` with its
   * value then in force), run in the change's unit after the version check and before any proof is
   * spent; a field issue refuses the whole change (the AI model lists' server checks, G4b).
   */
  checkResult?: (
    values: ReadonlyMap<string, string>,
    changed: ReadonlySet<string>,
  ) => readonly FieldIssue[],
  /**
   * The page lock taken first in the change's unit, so a parallel save of the same page waits and
   * `checkResult` reads what it committed (settings checked together, such as opening hours).
   */
  lockPage?: SettingsLockedPage,
  /** The Market's own values in force while it has no row (the reviews numbers). */
  defaultOf?: DefaultOf,
): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const changes = input?.changes;
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > allowedCodes.length) {
    return err({ code: 'validation.failed', fields: [{ path: 'changes', code: 'value' }] });
  }
  const fields: FieldIssue[] = [];
  const checkedChanges: Checked[] = [];
  const codes = new Set<string>();
  changes.forEach((change: unknown, index) => {
    const checked = checkChange(allowedCodes, change as SettingChangeInput, `changes.${index}.`);
    if (Array.isArray(checked)) {
      fields.push(...checked);
    } else if (codes.has(checked.definition.code)) {
      fields.push({ path: `changes.${index}.code`, code: 'duplicate' });
    } else {
      codes.add(checked.definition.code);
      checkedChanges.push(checked);
    }
  });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();
  const reviewPolicy = await settingsReview(deps, context);
  // Where changes are reviewed, a missing note refuses the page before anything is written (the
  // review recorder checks it again per change).
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (reviewPolicy.reviewed && (note.length === 0 || note.length > 500)) {
    return err({ code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] });
  }
  return deps.unitOfWork.run<readonly SettingChangeView[], SettingsFailure>(
    context.market,
    async () => {
      if (lockPage !== undefined) await deps.settings.lockPage(context.market, lockPage);
      // Every version first, so a stale one saves nothing (the unit also rolls back on an error).
      let stepUpNeeded = stepUp !== undefined && stepUp.when === undefined;
      for (const { definition, seen, next } of checkedChanges) {
        const row = await deps.settings.find(context.market, definition.code);
        if ((row?.version ?? 0) !== seen) return err({ code: 'settings.conflict' as const });
        const was = row?.value ?? defaultValueOf(definition, defaultOf);
        if (stepUp?.when?.(definition.code, was, next) === true) {
          stepUpNeeded = true;
        }
      }
      if (checkResult !== undefined) {
        const rows = await deps.settings.list(context.market);
        const values = new Map<string, string>();
        for (const code of allowedCodes) {
          const definition = findDefinition(code)!;
          const stored = rows.find((row) => row.code === code)?.value;
          values.set(
            code,
            stored === undefined
              ? defaultValueOf(definition, defaultOf)
              : (acceptedValue(definition, stored) ?? definition.safeValue),
          );
        }
        for (const { definition, next } of checkedChanges) values.set(definition.code, next);
        const issues = checkResult(values, codes);
        if (issues.length > 0) {
          return err({ code: 'validation.failed' as const, fields: [...issues] });
        }
      }
      // The proof is spent only for a change that would be saved; a refusal commits nothing.
      if (stepUp !== undefined && stepUpNeeded) {
        const spent = await deps.stepUp.consume(context, stepUp.action);
        if (!spent.ok) return err(stepUpFailure(spent.error));
      }
      const views: SettingChangeView[] = [];
      for (const checked of checkedChanges) {
        const result = await applyChecked(
          deps,
          context,
          adminId,
          checked,
          now,
          reviewPolicy,
          input.note,
          defaultOf,
        );
        if (!result.ok) return result;
        views.push(result.value);
      }
      return ok(views);
    },
  );
}

/** The admin step-up a change spends; with `when`, only for the changes it holds for. */
export interface StepUpRule {
  readonly action: string;
  /**
   * Whether changing `code` from the stored value (`was`) to `next` needs the proof (for example
   * raising an AI cap, never lowering one). Absent: every change needs it.
   */
  readonly when?: (code: string, was: string, next: string) => boolean;
}

/** identity's refusal of the step-up, as a settings change answers it; anything else stays closed. */
export function stepUpFailure(refusal: StepUpRefusal): SettingsFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/**
 * Restores a Market setting's value before a change that a reviewer rejected or its author
 * withdrew, in the open unit of that decision (System requests). Only while the setting still
 * holds the value after the change; a code no longer defined is gone. The decision's admin stamps
 * the change; it is a new version with its history and audit row, and opens no new review.
 */
export async function revertSetting(
  deps: SettingsDependencies,
  context: CallContext,
  request: {
    readonly subjectRef: string;
    readonly before: Readonly<Record<string, unknown>>;
    readonly after: Readonly<Record<string, unknown>>;
  },
): Promise<'reverted' | 'changed-since' | 'gone' | 'not-permitted'> {
  const adminId = adminAccountId(context);
  if (adminId === null) throw new Error('settings: a revert needs a signed-in admin');
  const definition = findDefinition(request.subjectRef);
  const restore = definition === null ? null : acceptedValue(definition, request.before.value);
  if (definition === null || restore === null) return 'gone';
  const row = await deps.settings.find(context.market, definition.code);
  const current = row?.value ?? definition.defaultValue;
  if (current !== request.after.value) return 'changed-since';
  if (definition.code === AI_DESCRIPTION_WRITER_CODE && restore === 'on') return 'not-permitted';
  // A revert never allows more AI (a cap raised or lifted, the stop switched off): that needs the
  // AI Gateway key and a fresh two-step code (design section 8); tightening goes ahead.
  if (loosensAi(definition.code, current, restore)) return 'not-permitted';
  if (loosensAgents(definition.code, current, restore)) return 'not-permitted';
  // Nor does it take the model away from, or set the share to 0 for, a live in-house stage: a
  // stage is changed only with its checks (Hassan, G6b review 1). Switching the stage off is free.
  if (await strandsLiveInHouseStage(deps, context, definition.code, restore)) {
    return 'not-permitted';
  }
  // A reviewer without the stop's own key never switches the emergency stop off (Hassan, PR 2b);
  // restoring it on after a rejected "off" is the safe side and goes ahead.
  if (definition.code === OFFER_REVIEW_EMERGENCY_STOP_CODE && restore === 'off') {
    return 'not-permitted';
  }
  // The stores' own hours go on only with their page's key, a fresh two-step code and the check
  // that every node is ready (ADR-0064); switching them off goes ahead.
  if (definition.code === ORDER_ACCEPTANCE_STORE_HOURS_CODE && restore === 'on') {
    return 'not-permitted';
  }
  // A way into buyers' accounts opens only with its page's key and a fresh two-step code; closing
  // it goes ahead.
  if (SIGN_IN_METHOD_CODES.includes(definition.code) && restore === 'on') return 'not-permitted';
  // Sign-up opens only with its page's key and a fresh two-step code; closing it goes ahead.
  if (definition.code === SELLER_SIGN_UP_CODE && restore === 'on') return 'not-permitted';
  // An outside service is asked only after its page's key and a fresh two-step code; off goes ahead.
  if (definition.code === SELLER_REGISTER_LOOKUP_CODE && restore === 'on') return 'not-permitted';
  // Mail to sellers starts only on its page; stopping it goes ahead.
  if (definition.code === SELLER_REMINDERS_CODE && restore === 'on') return 'not-permitted';
  // The same for a courier, whose deliveries cost money.
  if (COURIER_SWITCH_CODES.includes(definition.code) && restore === 'on') return 'not-permitted';
  // Sending through an outside service starts only on its own page, with the check that it is ready.
  if (definition.code === MAIL_SENDING_CODE && restore === 'on') return 'not-permitted';
  // A tax control changes only through its own proposal and code, which open no review.
  if (TAX_CONTROL_CODES.includes(definition.code)) return 'not-permitted';
  if (await passesSpecialPeriods(deps, context, definition.code, restore)) return 'not-permitted';
  const version = (row?.version ?? 0) + 1;
  const now = deps.clock.now();
  const applied = await deps.settings.apply(context.market, {
    code: definition.code,
    value: restore,
    previousValue: row?.value ?? null,
    version,
    changedAt: now,
    changedBy: adminId,
    note: null,
  });
  if (!applied) return 'changed-since';
  await deps.audit.record(context, changeEntry(definition, current, restore, version));
  return 'reverted';
}

/**
 * Whether restoring `restore` to an in-house model or share would leave that task type's stored
 * stage live without a model (`none`) or without its own share (0), which its change refuses.
 */
async function strandsLiveInHouseStage(
  deps: SettingsDependencies,
  context: CallContext,
  code: string,
  restore: string,
): Promise<boolean> {
  const task = AI_MODEL_TASKS.find(
    (candidate) =>
      code === aiInHouseModelCode(candidate) ||
      code === aiInHouseShadowCode(candidate) ||
      code === aiInHouseRolloutCode(candidate),
  );
  if (task === undefined) return false;
  const stageCode = aiInHouseStageCode(task);
  const stageDefinition = findDefinition(stageCode)!;
  const row = await deps.settings.find(context.market, stageCode);
  const stage =
    row === null
      ? stageDefinition.defaultValue
      : (acceptedValue(stageDefinition, row.value) ?? stageDefinition.safeValue);
  if (code === aiInHouseModelCode(task)) return stage !== 'off' && restore === AI_MODELS_NONE;
  if (code === aiInHouseShadowCode(task)) return stage === 'shadow' && Number(restore) === 0;
  return stage === 'percent' && Number(restore) === 0;
}

/**
 * Whether restoring one of the two limits that are checked together (open periods, special days)
 * would pass what the audit row of a store's save holds. The other one without a row stands at the
 * Market's config value, which only the page knows: the restored value was in force beside it, so
 * only a row written since can break the pair.
 */
async function passesSpecialPeriods(
  deps: SettingsDependencies,
  context: CallContext,
  code: string,
  restore: string,
): Promise<boolean> {
  const other =
    code === STORE_HOURS_PERIODS_PER_DAY_CODE
      ? STORE_HOURS_SPECIAL_DAYS_CODE
      : code === STORE_HOURS_SPECIAL_DAYS_CODE
        ? STORE_HOURS_PERIODS_PER_DAY_CODE
        : null;
  if (other === null) return false;
  // The page's own saves take the same lock, so neither side checks against a value that is changing.
  await deps.settings.lockPage(context.market, 'order-acceptance');
  const row = await deps.settings.find(context.market, other);
  return row !== null && tooManySpecialPeriods(Number(restore), Number(row.value));
}
