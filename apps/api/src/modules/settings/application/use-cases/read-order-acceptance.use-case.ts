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
}

/**
 * `settings.read-order-acceptance`: the nine Order acceptance settings of the Market, for
 * `ordering` through the settings facade. Rule `system`: the payment confirmation and the two
 * deadline jobs run as the Market's system actor ({@link ReadPublicOrderAcceptance} is the twin for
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

/**
 * `settings.read-public-order-acceptance`: the same answer for checkout and its delivery options,
 * read as the buyer (owner decisions of 30 Nov 2026: offer only the choices the seller can accept
 * in time). Rule `anonymous`: the Market's acceptance timings are public, nothing private, like the
 * cart mode; the system actor keeps {@link ReadOrderAcceptance}.
 */
export class ReadPublicOrderAcceptance extends UseCase<
  Record<string, never>,
  OrderAcceptanceSettings,
  { readonly code: 'settings.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-public-order-acceptance',
    rule: { kind: 'anonymous' },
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

async function readOrderAcceptance(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<OrderAcceptanceSettings, { readonly code: 'settings.unavailable' }>> {
  const read = (code: string) => readSettingValue(deps, context, code, { strict: true });
  const [mode, fast, business, fastTarget, businessTarget, days, open, close, grace] =
    await Promise.all([
      read(ORDER_ACCEPTANCE_MODE_CODE),
      read(ORDER_ACCEPTANCE_FAST_MINUTES_CODE),
      read(ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE),
      read(ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE),
      read(ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE),
      read(ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE),
      read(ORDER_ACCEPTANCE_OPENS_CODE),
      read(ORDER_ACCEPTANCE_CLOSES_CODE),
      read(ORDER_READY_GRACE_HOURS_CODE),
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
  });
}
