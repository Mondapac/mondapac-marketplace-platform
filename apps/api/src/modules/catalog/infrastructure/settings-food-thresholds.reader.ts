import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { FoodThresholdsReader } from '../application/ports/diet-facts';
import type { ComputedDietThresholds } from '../domain/food-facts';

/** No "low" label on a guess: a threshold under zero matches no panel. */
const NO_LABEL: ComputedDietThresholds = Object.freeze({
  lowSugarMax: -1,
  lowSaltMax: -1,
  lowCarbMax: -1,
});

/**
 * {@link FoodThresholdsReader} on `SettingsFacade.foodDataSettings` (DA1), which answers its safe
 * values on any failure. A throw or a value that is not a finite number is no label (fail closed).
 */
export class SettingsFoodThresholdsReader implements FoodThresholdsReader {
  constructor(private readonly settings: SettingsFacade) {}

  async thresholds(context: CallContext): Promise<ComputedDietThresholds> {
    try {
      const { thresholds } = await this.settings.foodDataSettings(context);
      const safe = (value: number) => (Number.isFinite(value) ? value : -1);
      return {
        lowSugarMax: safe(thresholds.lowSugarMax),
        lowSaltMax: safe(thresholds.lowSaltMax),
        lowCarbMax: safe(thresholds.lowCarbMax),
      };
    } catch {
      return NO_LABEL;
    }
  }
}
