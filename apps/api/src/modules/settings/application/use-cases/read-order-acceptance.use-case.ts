import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE,
  ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE,
  ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_CLOSES_CODE,
  ORDER_ACCEPTANCE_FAST_MINUTES_CODE,
  ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_MODE_CODE,
  ORDER_ACCEPTANCE_OPENS_CODE,
  ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE,
  ORDER_ACCEPTANCE_STORE_HOURS_CODE,
  ORDER_READY_GRACE_HOURS_CODE,
  type OrderAcceptanceMode,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readSettingValue } from '../settings-flow';

/** The Market's Order acceptance settings as `ordering` uses them (seller accept flow, phase 2). */
export interface OrderAcceptanceSettings {
  readonly mode: OrderAcceptanceMode;
  /** Minutes an `instant` or `same_day` order waits for its seller. */
  readonly fastMinutes: number;
  /** Business minutes a `scheduled` or `pickup` order waits. */
  readonly businessMinutes: number;
  /**
   * The late-acceptance targets on the same clocks (seller health). Never longer than their
   * acceptance times: a stored target that is longer is read as the acceptance time.
   */
  readonly fastTargetMinutes: number;
  readonly businessTargetMinutes: number;
  /** ISO weekdays (1 Monday to 7 Sunday), ascending, and the local opening and closing times. */
  readonly businessHours: {
    readonly days: readonly number[];
    readonly open: string;
    readonly close: string;
  };
  /** Hours past its ready-by promise an accepted order may stay not ready. */
  readonly readyGraceHours: number;
  /** Minutes before the deadline an unanswered order's seller is reminded once; 0 is off. */
  readonly reminderMinutes: number;
  /**
   * Whether orders follow each store's own opening hours and status (ADR-0064 decision 10); off,
   * every store follows `businessHours`.
   */
  readonly storeHoursEnabled: boolean;
}

/**
 * `settings.read-order-acceptance`: the eleven Order acceptance settings of the Market, for
 * `ordering` through the settings facade. Rule `system`: the payment confirmation and the two
 * deadline jobs run as the Market's system actor (`ReadPublicOrderAcceptance` is the twin for
 * checkout). A missing row is the default; an unreadable store,
 * an invalid stored value or hours that do not open before they close is `settings.unavailable`,
 * never a guess: ordering then retries the confirmation or leaves the deadlines for the next run.
 */
export class ReadOrderAcceptance extends UseCase<
  Record<string, never>,
  OrderAcceptanceSettings,
  { readonly code: 'settings.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-order-acceptance',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<OrderAcceptanceSettings, { readonly code: 'settings.unavailable' }>> {
    return readOrderAcceptance(this.deps, context);
  }
}

/** The settings read in one go, for both twins. */
export async function readOrderAcceptance(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<OrderAcceptanceSettings, { readonly code: 'settings.unavailable' }>> {
  const read = (code: string) => readSettingValue(deps, context, code, { strict: true });
  const [
    mode,
    fast,
    business,
    fastTarget,
    businessTarget,
    days,
    open,
    close,
    grace,
    reminder,
    storeHours,
  ] = await Promise.all([
    read(ORDER_ACCEPTANCE_MODE_CODE),
    read(ORDER_ACCEPTANCE_FAST_MINUTES_CODE),
    read(ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE),
    read(ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE),
    read(ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE),
    read(ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE),
    read(ORDER_ACCEPTANCE_OPENS_CODE),
    read(ORDER_ACCEPTANCE_CLOSES_CODE),
    read(ORDER_READY_GRACE_HOURS_CODE),
    read(ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE),
    read(ORDER_ACCEPTANCE_STORE_HOURS_CODE),
  ]);
  if (
    mode === null ||
    fast === null ||
    business === null ||
    fastTarget === null ||
    businessTarget === null ||
    days === null ||
    open === null ||
    close === null ||
    grace === null ||
    reminder === null ||
    storeHours === null ||
    open >= close
  ) {
    return err({ code: 'settings.unavailable' });
  }
  return ok({
    mode: mode as OrderAcceptanceMode,
    fastMinutes: Number(fast),
    businessMinutes: Number(business),
    fastTargetMinutes: Math.min(Number(fastTarget), Number(fast)),
    businessTargetMinutes: Math.min(Number(businessTarget), Number(business)),
    businessHours: { days: days.split(',').map(Number), open, close },
    readyGraceHours: Number(grace),
    reminderMinutes: Number(reminder),
    storeHoursEnabled: storeHours === 'on',
  });
}
