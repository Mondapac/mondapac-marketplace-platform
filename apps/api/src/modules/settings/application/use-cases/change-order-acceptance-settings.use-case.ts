import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ORDER_ACCEPTANCE_MANAGE } from '../../contracts/permissions';
import { SETTINGS_ORDER_ACCEPTANCE_STEP_UP } from '../../contracts/step-up';
import {
  ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE,
  ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_CLOSES_CODE,
  ORDER_ACCEPTANCE_CODES,
  ORDER_ACCEPTANCE_FAST_MINUTES_CODE,
  ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_OPENS_CODE,
  ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE,
  STORE_HOURS_PERIODS_PER_DAY_CODE,
  STORE_HOURS_SPECIAL_DAYS_CODE,
  tooManySpecialPeriods,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  changeSettings,
  type DefaultOf,
  type FieldIssue,
  type SettingChangeView,
  type SettingsFailure,
} from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Order acceptance code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * The business hours as they would stand after the change must open before they close; checked in
 * the change's unit, under the page lock, against the stored value of the one not changed. Both
 * are `HH:MM` texts once the definitions accept them, so text order is time order. The issue names
 * the closing time when it changed, else the opening time.
 */
function hoursOpenBeforeClose(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  if (!changed.has(ORDER_ACCEPTANCE_OPENS_CODE) && !changed.has(ORDER_ACCEPTANCE_CLOSES_CODE)) {
    return [];
  }
  const open = values.get(ORDER_ACCEPTANCE_OPENS_CODE) ?? '';
  const close = values.get(ORDER_ACCEPTANCE_CLOSES_CODE) ?? '';
  if (open < close) return [];
  const path = changed.has(ORDER_ACCEPTANCE_CLOSES_CODE)
    ? ORDER_ACCEPTANCE_CLOSES_CODE
    : ORDER_ACCEPTANCE_OPENS_CODE;
  return [{ path, code: 'opens-before-closes' }];
}

/** Each target time and the acceptance time it sits inside (same clock). */
const TARGET_PAIRS: readonly (readonly [target: string, time: string])[] = [
  [ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE, ORDER_ACCEPTANCE_FAST_MINUTES_CODE],
  [ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE, ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE],
];

/**
 * A target time may not be longer than its acceptance time, as both would stand after the change.
 * The issue names the target when it changed, else the acceptance time.
 */
function targetsWithinTimes(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const [target, time] of TARGET_PAIRS) {
    if (!changed.has(target) && !changed.has(time)) continue;
    if (Number(values.get(target)) <= Number(values.get(time))) continue;
    issues.push({ path: changed.has(target) ? target : time, code: 'target-within-time' });
  }
  return issues;
}

const pageIssues = (
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] => [
  ...hoursOpenBeforeClose(values, changed),
  ...targetsWithinTimes(values, changed),
  ...reminderBeforeDeadline(values, changed),
  ...specialPeriodsFit(values, changed),
];

/** Named at the special days when they changed, else at the periods. */
function specialPeriodsFit(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  const path = [STORE_HOURS_SPECIAL_DAYS_CODE, STORE_HOURS_PERIODS_PER_DAY_CODE].find((code) =>
    changed.has(code),
  );
  if (path === undefined) return [];
  const periods = Number(values.get(STORE_HOURS_PERIODS_PER_DAY_CODE));
  const days = Number(values.get(STORE_HOURS_SPECIAL_DAYS_CODE));
  return tooManySpecialPeriods(periods, days) ? [{ path, code: 'too-many-special-periods' }] : [];
}

/**
 * The reminder lead time as it would stand after the change must be shorter than both acceptance
 * times (0 is off and always fine); checked in the change's unit against the stored value of any
 * of the three not changed. The issue names the reminder, whichever of the three changed.
 */
function reminderBeforeDeadline(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  const touched = [
    ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE,
    ORDER_ACCEPTANCE_FAST_MINUTES_CODE,
    ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE,
  ].some((code) => changed.has(code));
  if (!touched) return [];
  const minutes = (code: string) => Number(values.get(code));
  const reminder = minutes(ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE);
  const shortest = Math.min(
    minutes(ORDER_ACCEPTANCE_FAST_MINUTES_CODE),
    minutes(ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE),
  );
  if (reminder === 0 || reminder < shortest) return [];
  return [{ path: ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE, code: 'reminder-after-deadline' }];
}

/**
 * `settings.change-order-acceptance-settings` (seller accept flow, phase 2): an admin holding the
 * protected key saves the Order acceptance page, every changed setting with the version they saw,
 * all or nothing. Every change spends a fresh two-step code of the admin in the change's unit
 * (`settings.order-acceptance.change`; owner decision of 30 Nov 2026). Refused in acting-as,
 * audited per setting; a stale version of any setting is a conflict that saves nothing. The
 * business hours must open before they close, each target time may not be longer than its
 * acceptance time, and the reminder lead time must be shorter than both acceptance times (0 is
 * off), counting the stored value of the one not changed, checked in the change's unit under the
 * page lock. The page also holds the switch and the limits of the stores' own hours (ADR-0064
 * decision 10): a limit without a row stands at the Market's config value (`defaultOf`).
 */
export class ChangeOrderAcceptanceSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-order-acceptance-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ACCEPTANCE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly defaultOf: (context: CallContext) => DefaultOf,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(
      this.deps,
      context,
      ORDER_ACCEPTANCE_CODES,
      input ?? {},
      { action: SETTINGS_ORDER_ACCEPTANCE_STEP_UP },
      pageIssues,
      // Two admins saving the opening and the closing time at once would each check the other's
      // old value; the page lock makes the second wait and check what the first committed.
      'order-acceptance',
      this.defaultOf(context),
    );
  }
}
