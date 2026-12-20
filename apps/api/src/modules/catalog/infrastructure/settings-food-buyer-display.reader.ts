import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { FoodBuyerDisplayReader } from '../application/ports/diet-facts';

/**
 * {@link FoodBuyerDisplayReader} on `SettingsFacade.foodDataSettings` (DA5's switch), which
 * answers its safe values (off) on any failure. A throw or anything but `true` is off.
 */
export class SettingsFoodBuyerDisplayReader implements FoodBuyerDisplayReader {
  constructor(private readonly settings: SettingsFacade) {}

  async shown(context: CallContext): Promise<boolean> {
    try {
      const { buyerDisplay } = await this.settings.foodDataSettings(context);
      return buyerDisplay === true;
    } catch {
      return false;
    }
  }
}
