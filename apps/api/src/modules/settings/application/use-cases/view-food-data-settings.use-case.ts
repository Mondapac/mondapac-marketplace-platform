import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_FOOD_DATA_VIEW } from '../../contracts/permissions';
import {
  AI_CAPABILITY_SWITCHES,
  AI_GATEWAY_EMERGENCY_STOP_CODE,
  FOOD_DATA_CODES,
  FOOD_ENTRY_BARCODE_CLEARED,
  FOOD_ENTRY_LABEL_PHOTO_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  readStoredSettings,
  viewSettings,
  type SettingsFailure,
  type SettingView,
} from '../settings-flow';

/** The capability switch the label reading needs (registered by catalog in DA2). */
export const FOOD_LABEL_READ_CAPABILITY = 'catalog.label-read';
export const FOOD_LABEL_READ_SWITCH_CODE = 'ai-capability-catalog-label-read';

/**
 * Whether the label reading can work in the Market, as the page shows it beside its toggle.
 * `ready` only when the method is on, the Market's AI emergency stop is off and the capability's
 * own switch exists and is on. Anything else, an unreadable store included, is not ready: sellers
 * then enter by hand (fail closed). The AI Gateway still checks its own gates (evaluation, caps,
 * the seller switch) on each call; this is the page's summary, never a permission.
 */
export interface FoodLabelReadStatus {
  readonly ready: boolean;
  /** Why it is not ready; null when it is. */
  readonly reason:
    'method-off' | 'ai-stopped' | 'capability-missing' | 'capability-off' | 'unreadable' | null;
}

export interface FoodDataSettingsView {
  readonly settings: readonly SettingView[];
  readonly labelRead: FoodLabelReadStatus;
  /** False while the barcode database's licence is not cleared: the toggle stays disabled. */
  readonly barcodeAvailable: boolean;
}

/** The label reading's status from the stored values (`null`: the store could not be read). */
export function labelReadStatus(
  stored: Readonly<Record<string, string>> | null,
  methodOn: boolean,
): FoodLabelReadStatus {
  if (stored === null) return { ready: false, reason: 'unreadable' };
  if (!methodOn) return { ready: false, reason: 'method-off' };
  // The emergency stop is off unless a row says otherwise (its default).
  if ((stored[AI_GATEWAY_EMERGENCY_STOP_CODE] ?? 'off') !== 'off') {
    return { ready: false, reason: 'ai-stopped' };
  }
  if (AI_CAPABILITY_SWITCHES[FOOD_LABEL_READ_SWITCH_CODE] !== FOOD_LABEL_READ_CAPABILITY) {
    return { ready: false, reason: 'capability-missing' };
  }
  // A capability switch is on by default (G4d3); a stored value other than `on` is off.
  if ((stored[FOOD_LABEL_READ_SWITCH_CODE] ?? 'on') !== 'on') {
    return { ready: false, reason: 'capability-off' };
  }
  return { ready: true, reason: null };
}

/**
 * `settings.view-food-data-settings` (diet and allergen plan, DA1): an admin reads the Catalogue ›
 * Allergen data entry page (the two entry method switches, the three computed label thresholds
 * and the "free from" coverage) with their versions, the label reading's AI status and whether
 * the barcode lookup may be switched on yet.
 */
export class ViewFoodDataSettings extends UseCase<
  Record<string, never>,
  FoodDataSettingsView,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-food-data-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_FOOD_DATA_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<FoodDataSettingsView, SettingsFailure>> {
    const settings = await viewSettings(this.deps, context, FOOD_DATA_CODES);
    if (!settings.ok) return settings;
    const methodOn =
      settings.value.find((view) => view.code === FOOD_ENTRY_LABEL_PHOTO_CODE)?.value === 'on';
    const stored = await readStoredSettings(this.deps, context, [
      AI_GATEWAY_EMERGENCY_STOP_CODE,
      FOOD_LABEL_READ_SWITCH_CODE,
    ]);
    return ok({
      settings: settings.value,
      labelRead: labelReadStatus(stored, methodOn),
      barcodeAvailable: FOOD_ENTRY_BARCODE_CLEARED,
    });
  }
}
