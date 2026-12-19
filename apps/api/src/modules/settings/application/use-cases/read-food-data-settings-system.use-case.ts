import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SettingsDependencies } from '../settings-dependencies';
import { readFoodDataSettings, type FoodDataSettings } from './read-food-data-settings.use-case';

/** `settings.read-food-data-settings-system`: the same read for the system actor of a job. */
export class ReadFoodDataSettingsSystem extends UseCase<
  Record<string, never>,
  FoodDataSettings,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-food-data-settings-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<FoodDataSettings, never>> {
    return readFoodDataSettings(this.deps, context);
  }
}
