import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { FoodBarcodeSwitch } from '../application/ports/food-barcode';

/**
 * {@link FoodBarcodeSwitch} on `SettingsFacade.foodDataSettings` (DA1), whose `barcode` is false
 * while the data licence is not cleared. Only an explicit `true` is on; a throw is off (fail closed).
 */
export class SettingsBarcodeSwitch implements FoodBarcodeSwitch {
  constructor(private readonly settings: SettingsFacade) {}

  async on(context: CallContext): Promise<boolean> {
    try {
      return (await this.settings.foodDataSettings(context)).barcode === true;
    } catch {
      return false;
    }
  }
}
