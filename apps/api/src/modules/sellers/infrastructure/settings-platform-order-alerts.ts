import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { PlatformOrderAlertsSource } from '../application/ports/platform-order-alerts';
import type { PlatformOrderAlerts } from '../domain/order-alerts';

/** {@link PlatformOrderAlertsSource} on the settings facade. */
export class SettingsPlatformOrderAlerts implements PlatformOrderAlertsSource {
  constructor(private readonly settings: SettingsFacade) {}

  async read(context: CallContext): Promise<PlatformOrderAlerts> {
    // Not `outsideHours`: ordering applies it, and no panel shows it.
    const alerts = await this.settings.orderAlerts(context);
    return {
      tone: alerts.tone,
      volume: alerts.volume,
      repeat: alerts.repeat,
      firstSeconds: alerts.firstSeconds,
      laterSeconds: alerts.laterSeconds,
      silenceMinutes: alerts.silenceMinutes,
      sellerMayTurnOff: alerts.sellerMayTurnOff,
      counterScreen: alerts.counterScreen,
      phoneNotifications: alerts.phoneNotifications,
    };
  }
}
