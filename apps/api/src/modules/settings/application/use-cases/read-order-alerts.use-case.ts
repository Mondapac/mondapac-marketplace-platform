import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  findDefinition,
  ORDER_ALERTS_CODES,
  ORDER_ALERTS_COUNTER_SCREEN_CODE,
  ORDER_ALERTS_FIRST_SECONDS_CODE,
  ORDER_ALERTS_LATER_SECONDS_CODE,
  ORDER_ALERTS_OUTSIDE_HOURS_CODE,
  ORDER_ALERTS_PHONE_CODE,
  ORDER_ALERTS_REPEAT_CODE,
  ORDER_ALERTS_SELLER_OFF_CODE,
  ORDER_ALERTS_SILENCE_MINUTES_CODE,
  ORDER_ALERTS_TONE_CODE,
  ORDER_ALERTS_VOLUME_CODE,
  type AlertTone,
  type AlertVolume,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/** How the seller panel rings for a waiting order, as the Market set it. */
export interface OrderAlertsSettings {
  /** What a shop starts with; it may choose its own. */
  readonly tone: AlertTone;
  readonly volume: AlertVolume;
  readonly repeat: boolean;
  /** The Market's alone. */
  readonly firstSeconds: number;
  readonly laterSeconds: number;
  readonly silenceMinutes: number;
  readonly outsideHours: boolean;
  /** Whether a shop or a device may turn the order sound or its repeating off. */
  readonly sellerMayTurnOff: boolean;
  /** Whether shops may open the Counter screen (panel sound phase 3). */
  readonly counterScreen: boolean;
  /** Whether phone notifications (Web Push) are open to the shops. */
  readonly phoneNotifications: boolean;
}

function settingsOf(stored: Readonly<Record<string, string>>): OrderAlertsSettings {
  const value = (code: string) => stored[code] ?? findDefinition(code)!.defaultValue;
  return {
    tone: value(ORDER_ALERTS_TONE_CODE) as AlertTone,
    volume: value(ORDER_ALERTS_VOLUME_CODE) as AlertVolume,
    repeat: value(ORDER_ALERTS_REPEAT_CODE) === 'on',
    firstSeconds: Number(value(ORDER_ALERTS_FIRST_SECONDS_CODE)),
    laterSeconds: Number(value(ORDER_ALERTS_LATER_SECONDS_CODE)),
    silenceMinutes: Number(value(ORDER_ALERTS_SILENCE_MINUTES_CODE)),
    outsideHours: value(ORDER_ALERTS_OUTSIDE_HOURS_CODE) === 'on',
    sellerMayTurnOff: value(ORDER_ALERTS_SELLER_OFF_CODE) === 'on',
    counterScreen: value(ORDER_ALERTS_COUNTER_SCREEN_CODE) === 'on',
    phoneNotifications: value(ORDER_ALERTS_PHONE_CODE) === 'on',
  };
}

/** What rings while the store cannot be read: the launch settings (each code's safe value). */
export const ORDER_ALERTS_SAFE: OrderAlertsSettings = Object.freeze(
  settingsOf(
    Object.fromEntries(ORDER_ALERTS_CODES.map((code) => [code, findDefinition(code)!.safeValue])),
  ),
);

/** The one read behind both use cases; an unreadable store answers the launch settings. */
export async function readOrderAlerts(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<OrderAlertsSettings, never>> {
  const stored = await readStoredSettings(deps, context, ORDER_ALERTS_CODES);
  return ok(stored === null ? ORDER_ALERTS_SAFE : settingsOf(stored));
}

/**
 * `settings.read-order-alerts` (panel sound phase 1): the Market's Order alerts for the seller
 * panel's own reads (`sellers`, `ordering`), through the settings facade. No secret: any signed-in
 * panel user. An unreadable store answers the launch settings.
 */
export class ReadOrderAlerts extends UseCase<Record<string, never>, OrderAlertsSettings, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-order-alerts',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<OrderAlertsSettings, never>> {
    return readOrderAlerts(this.deps, context);
  }
}
