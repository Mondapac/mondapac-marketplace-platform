import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  busyStepsOf,
  STORE_HOURS_BUSY_STEPS_CODE,
  STORE_HOURS_CLOSED_DAYS_MAX_CODE,
  STORE_HOURS_LIMIT_CODES,
  STORE_HOURS_PAUSE_MAX_HOURS_CODE,
  STORE_HOURS_PERIODS_PER_DAY_CODE,
  STORE_HOURS_PICKUP_DAYS_AHEAD_CODE,
  STORE_HOURS_SPECIAL_DAYS_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';
import { storeHoursDefaultOf, type StoreHoursConfigLimits } from '../store-hours-defaults';

/** The Market's limits of store hours and status in force (ADR-0064 decision 10). */
export interface StoreHoursLimitsSettings {
  readonly periodsPerDayMax: number;
  readonly specialDaysMax: number;
  /** The longest busy time or pause. */
  readonly pauseMaxMinutes: number;
  readonly busyStepsMinutes: readonly number[];
  readonly closedDaysMax: number;
  readonly pickupDaysAheadMax: number;
}

/**
 * `settings.read-store-hours-limits`: the limits for `sellers` (what a store may save) and
 * `ordering` (how far ahead a closed store takes a Pickup order), for any request of the Market;
 * the gate reads it as an anonymous actor and none of it is secret. No job needs them, so there is
 * no system twin. A limit without a row is the Market config value. An unreadable store, an invalid
 * stored value or a Market without the config section is `settings.unavailable`, never a guess.
 */
export class ReadStoreHoursLimits extends UseCase<
  Record<string, never>,
  StoreHoursLimitsSettings,
  { readonly code: 'settings.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-store-hours-limits',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly configOf: (context: CallContext) => StoreHoursConfigLimits | undefined,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<StoreHoursLimitsSettings, { readonly code: 'settings.unavailable' }>> {
    const config = this.configOf(context);
    if (config === undefined) return err({ code: 'settings.unavailable' });
    const stored = await readStoredSettings(this.deps, context, STORE_HOURS_LIMIT_CODES, {
      strict: true,
    });
    if (stored === null) return err({ code: 'settings.unavailable' });
    const defaultOf = storeHoursDefaultOf(config);
    const valueOf = (code: string): string => stored[code] ?? defaultOf(code)!;
    const numberOf = (code: string): number => Number(valueOf(code));
    return ok({
      periodsPerDayMax: numberOf(STORE_HOURS_PERIODS_PER_DAY_CODE),
      specialDaysMax: numberOf(STORE_HOURS_SPECIAL_DAYS_CODE),
      pauseMaxMinutes: numberOf(STORE_HOURS_PAUSE_MAX_HOURS_CODE) * 60,
      busyStepsMinutes: busyStepsOf(valueOf(STORE_HOURS_BUSY_STEPS_CODE)),
      closedDaysMax: numberOf(STORE_HOURS_CLOSED_DAYS_MAX_CODE),
      pickupDaysAheadMax: numberOf(STORE_HOURS_PICKUP_DAYS_AHEAD_CODE),
    });
  }
}
