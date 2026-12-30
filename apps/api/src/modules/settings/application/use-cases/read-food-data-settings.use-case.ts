import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  AI_GATEWAY_EMERGENCY_STOP_CODE,
  FOOD_BUYER_DISPLAY_CODE,
  FOOD_DATA_CODES,
  FOOD_ENTRY_BARCODE_CLEARED,
  FOOD_ENTRY_BARCODE_CODE,
  FOOD_ENTRY_LABEL_PHOTO_CODE,
  FOOD_FREE_FROM_COVERAGE_CODE,
  FOOD_TEXT_KEYS,
  SOCIAL_NONE,
  foodTextCode,
  type FoodTextKey,
  FOOD_LOW_CARB_MAX_CODE,
  FOOD_LOW_SALT_MAX_CODE,
  FOOD_LOW_SUGAR_MAX_CODE,
  findDefinition,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';
import { FOOD_LABEL_READ_SWITCH_CODE, labelReadStatus } from './view-food-data-settings.use-case';

/** The Market's Allergen data entry settings as `catalog` uses them (DA1). */
export interface FoodDataSettings {
  /**
   * False when `buyerDisplay` is only the safe value: the store could not be read, or the stored
   * value is not one the setting allows. A reader for whom
   * "off" is not the safe answer looks here (the assistant's basket: a saved allergy).
   */
  readonly readable: boolean;
  /**
   * The buyer site shows diet and allergen data and offers Food preferences. False on an
   * unreadable store: a buyer site that cannot tell shows none.
   */
  readonly buyerDisplay: boolean;
  /** The label photo reading is switched on for sellers (the AI Gateway still decides each call). */
  readonly labelPhoto: boolean;
  /**
   * The label reading can work now: the method is on, the AI emergency stop is off and the
   * capability's own switch exists and is on. The seller form offers the photo button only when
   * true; the AI Gateway still checks each call (evaluation, caps, the seller switch).
   */
  readonly labelReadReady: boolean;
  /** The barcode lookup is switched on; always false while its licence is not cleared. */
  readonly barcode: boolean;
  /** Per 100 g or 100 mL: the highest value that still reads "low". */
  readonly thresholds: {
    readonly lowSugarMax: number;
    readonly lowSaltMax: number;
    readonly lowCarbMax: number;
  };
  /** Percent of a category's products with a complete statement before "free from" shows. */
  readonly freeFromCoveragePercent: number;
  /**
   * The buyer site's food warning texts an admin replaced (owner decision of 20 Dec 2026), by key;
   * a key left out shows the site's own text. Empty on an unreadable store.
   */
  readonly buyerTexts: Readonly<Partial<Record<FoodTextKey, string>>>;
}

function valuesOf(
  pick: (code: string) => string,
  stored: Readonly<Record<string, string>> | null,
  invalid: ReadonlySet<string> = new Set(),
): FoodDataSettings {
  const number = (code: string) => Number(pick(code));
  const labelPhoto = pick(FOOD_ENTRY_LABEL_PHOTO_CODE) === 'on';
  return Object.freeze({
    readable: stored !== null && !invalid.has(FOOD_BUYER_DISPLAY_CODE),
    buyerDisplay: pick(FOOD_BUYER_DISPLAY_CODE) === 'on',
    labelPhoto,
    labelReadReady: labelReadStatus(stored, labelPhoto).ready,
    barcode: FOOD_ENTRY_BARCODE_CLEARED && pick(FOOD_ENTRY_BARCODE_CODE) === 'on',
    thresholds: Object.freeze({
      lowSugarMax: number(FOOD_LOW_SUGAR_MAX_CODE),
      lowSaltMax: number(FOOD_LOW_SALT_MAX_CODE),
      lowCarbMax: number(FOOD_LOW_CARB_MAX_CODE),
    }),
    freeFromCoveragePercent: number(FOOD_FREE_FROM_COVERAGE_CODE),
    buyerTexts: Object.freeze(
      Object.fromEntries(
        FOOD_TEXT_KEYS.map((key) => [key, pick(foodTextCode(key))] as const).filter(
          ([, text]) => text !== SOCIAL_NONE,
        ),
      ),
    ),
  });
}

/** Every safe value: both methods off, no "low" label on a guess, "free from" only at 100 %. */
export const FOOD_DATA_SAFE_SETTINGS: FoodDataSettings = valuesOf(
  (code) => findDefinition(code)!.safeValue,
  null,
);

/** The settings read in one go, for both twins. */
export async function readFoodDataSettings(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<FoodDataSettings, never>> {
  const invalid = new Set<string>();
  const stored = await readStoredSettings(
    deps,
    context,
    [...FOOD_DATA_CODES, AI_GATEWAY_EMERGENCY_STOP_CODE, FOOD_LABEL_READ_SWITCH_CODE],
    { invalid },
  );
  if (stored === null) return ok(FOOD_DATA_SAFE_SETTINGS);
  return ok(
    valuesOf((code) => stored[code] ?? findDefinition(code)!.defaultValue, stored, invalid),
  );
}

/**
 * `settings.read-food-data-settings` (DA1): the Market's Allergen data entry settings for
 * `catalog` through the settings facade, under any caller (a seller's form, the buyer site's
 * filters). Rule `anonymous`: no secret, the same for every caller; the system actor of a job
 * reads the twin `ReadFoodDataSettingsSystem`. Never an error: an unreadable store answers
 * every safe value.
 */
export class ReadFoodDataSettings extends UseCase<Record<string, never>, FoodDataSettings, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-food-data-settings',
    rule: { kind: 'anonymous' },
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
