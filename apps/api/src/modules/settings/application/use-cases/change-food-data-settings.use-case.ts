import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_FOOD_DATA_MANAGE } from '../../contracts/permissions';
import { SETTINGS_FOOD_DATA_STEP_UP } from '../../contracts/step-up';
import {
  FOOD_DATA_CODES,
  FOOD_ENTRY_BARCODE_CLEARED,
  FOOD_ENTRY_BARCODE_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  changeSettings,
  type FieldIssue,
  type SettingChangeView,
  type SettingsFailure,
} from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each code of the page at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * The page as it would stand: the barcode lookup cannot be switched on while its data licence is
 * not cleared (`licence-pending`). Switching it off is always allowed.
 */
export function checkFoodData(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
  cleared: boolean = FOOD_ENTRY_BARCODE_CLEARED,
): readonly FieldIssue[] {
  if (cleared || !changed.has(FOOD_ENTRY_BARCODE_CODE)) return [];
  return values.get(FOOD_ENTRY_BARCODE_CODE) === 'on'
    ? [{ path: FOOD_ENTRY_BARCODE_CODE, code: 'licence-pending' }]
    : [];
}

/**
 * `settings.change-food-data-settings` (diet and allergen plan, DA1): an admin holding the
 * protected key saves the Allergen data entry page, every changed setting with the version they
 * saw, all or nothing. Refused in acting-as; every change spends a fresh two-step code in the
 * unit (`settings.food-data.change`), is audited per setting and reviewed where the Market
 * reviews the area.
 */
export class ChangeFoodDataSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-food-data-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_FOOD_DATA_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(
      this.deps,
      context,
      FOOD_DATA_CODES,
      input ?? {},
      { action: SETTINGS_FOOD_DATA_STEP_UP },
      // Only the changed barcode switch is checked, so no page lock is needed.
      (values, changed) => checkFoodData(values, changed),
    );
  }
}
