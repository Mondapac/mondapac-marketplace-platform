import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { LabelReadSwitch } from '../application/ports/label-read';

/**
 * {@link LabelReadSwitch} on `SettingsFacade.foodDataSettings` (DA1), which answers its safe values
 * (method off) on any failure. Only an explicit `true` is ready; a throw is not (fail closed).
 */
export class SettingsLabelReadSwitch implements LabelReadSwitch {
  constructor(private readonly settings: SettingsFacade) {}

  async ready(context: CallContext): Promise<boolean> {
    try {
      return (await this.settings.foodDataSettings(context)).labelReadReady === true;
    } catch {
      return false;
    }
  }
}
