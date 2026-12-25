import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { AcceptanceRules } from '../domain/acceptance';
import type { AcceptanceRulesReader } from './config-ordering-policy';

/**
 * The acceptance rules from the admin's Order acceptance settings (seller accept flow, phase 2),
 * through the settings facade: `manual` keeps the seller's acceptance step on; `automatic`
 * accepts at payment through the same path (one process). Null when the settings cannot be read.
 */
export class FacadeAcceptanceRules implements AcceptanceRulesReader {
  constructor(private readonly settings: SettingsFacade) {}

  async read(context: CallContext): Promise<AcceptanceRules | null> {
    const settings = await this.settings.orderAcceptance(context);
    if (settings === null) return null;
    return {
      enabled: settings.mode === 'manual',
      fastMinutes: settings.fastMinutes,
      businessMinutes: settings.businessMinutes,
      fastTargetMinutes: settings.fastTargetMinutes,
      businessTargetMinutes: settings.businessTargetMinutes,
      businessHours: settings.businessHours,
      readyGraceHours: settings.readyGraceHours,
      reminderMinutes: settings.reminderMinutes,
      storeHoursEnabled: settings.storeHoursEnabled,
    };
  }
}
