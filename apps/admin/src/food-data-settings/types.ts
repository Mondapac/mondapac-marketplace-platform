// Answers and keys of the Market's Allergen data entry routes (apps/api settings module; diet and
// allergen plan DA1, buyer site switch DA5). The panel follows what the API answers.

export const FOOD_DATA_VIEW_PERMISSION = 'settings.food-data.view';
export const FOOD_DATA_MANAGE_PERMISSION = 'settings.food-data.manage';

export const FOOD_DATA_PATH = 'settings/admin/food-data';

export const BUYER_DISPLAY_CODE = 'food-buyer-display';
export const LABEL_PHOTO_CODE = 'food-entry-label-photo';
export const BARCODE_CODE = 'food-entry-barcode';
export const LOW_SUGAR_CODE = 'food-low-sugar-max-g';
export const LOW_SALT_CODE = 'food-low-salt-max-mg';
export const LOW_CARB_CODE = 'food-low-carb-max-g';
export const COVERAGE_CODE = 'food-free-from-coverage-percent';

export const SWITCH_CODES = [BUYER_DISPLAY_CODE, LABEL_PHOTO_CODE, BARCODE_CODE] as const;
export type SwitchCode = (typeof SWITCH_CODES)[number];

export type NumberCode =
  typeof LOW_SUGAR_CODE | typeof LOW_SALT_CODE | typeof LOW_CARB_CODE | typeof COVERAGE_CODE;

/** The bounds the API checks; the page checks them first so a typo never leaves the page. */
export const NUMBER_BOUNDS: Readonly<Record<NumberCode, { min: number; max: number }>> = {
  [LOW_SUGAR_CODE]: { min: 0, max: 50 },
  [LOW_SALT_CODE]: { min: 0, max: 2000 },
  [LOW_CARB_CODE]: { min: 0, max: 50 },
  [COVERAGE_CODE]: { min: 1, max: 100 },
};

export const NUMBER_CODES = Object.keys(NUMBER_BOUNDS) as readonly NumberCode[];

export interface FoodDataSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
}

/** Why the label reading cannot work now, as the API tells it (`method-off`, `ai-stopped`, ...). */
export interface LabelReadStatus {
  readonly ready: boolean;
  readonly reason: string | null;
}

export interface FoodDataAnswer {
  readonly settings: readonly FoodDataSetting[];
  readonly labelRead: LabelReadStatus;
  /** False while the barcode database's licence is not cleared: the switch cannot be turned on. */
  readonly barcodeAvailable: boolean;
}

const DEFAULTS: Readonly<Record<string, string>> = {
  [BUYER_DISPLAY_CODE]: 'off',
  [LABEL_PHOTO_CODE]: 'off',
  [BARCODE_CODE]: 'off',
  [LOW_SUGAR_CODE]: '5',
  [LOW_SALT_CODE]: '120',
  [LOW_CARB_CODE]: '5',
  [COVERAGE_CODE]: '50',
};

/** One row of an answer, or its default when the API did not name it. */
export function settingOf(answer: Pick<FoodDataAnswer, 'settings'>, code: string): FoodDataSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? '',
      version: 0,
      updatedAt: null,
    }
  );
}

/** A whole number typed in the page, within its bounds, as the API stores it; null otherwise. */
export function numberValueOf(code: NumberCode, typed: string): string | null {
  const text = typed.trim();
  if (!/^(0|[1-9][0-9]{0,8})$/.test(text)) return null;
  const value = Number(text);
  const { min, max } = NUMBER_BOUNDS[code];
  return value >= min && value <= max ? text : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The answer checked: rows with a code, a text value and a whole version; else null. */
export function foodDataAnswerOf(value: unknown): FoodDataAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: FoodDataSetting[] = [];
  for (const row of value['settings'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      typeof row['value'] !== 'string' ||
      !Number.isInteger(row['version'])
    ) {
      return null;
    }
    rows.push({
      code: row['code'],
      value: row['value'],
      version: row['version'] as number,
      updatedAt: typeof row['updatedAt'] === 'string' ? row['updatedAt'] : null,
    });
  }
  const read = value['labelRead'];
  const labelRead: LabelReadStatus =
    isRecord(read) && typeof read['ready'] === 'boolean'
      ? {
          ready: read['ready'],
          reason: typeof read['reason'] === 'string' ? read['reason'] : null,
        }
      : { ready: false, reason: null };
  return { settings: rows, labelRead, barcodeAvailable: value['barcodeAvailable'] === true };
}
