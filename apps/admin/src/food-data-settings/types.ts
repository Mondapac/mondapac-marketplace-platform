// Answers and keys of the Market's Food data routes (apps/api settings module; diet and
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

/** One row of an answer, or its default when the API did not name it (a text: `none`). */
export function settingOf(answer: Pick<FoodDataAnswer, 'settings'>, code: string): FoodDataSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? (code.startsWith('food-text-') ? 'none' : ''),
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

/** The stored value of a buyer text the site writes itself (an empty box on the page). */
export const TEXT_NONE = 'none';
/** The most characters a buyer text may have (the API checks the same). */
export const TEXT_MAX = 200;

/**
 * The buyer site's food warning texts (owner decision of 20 Dec 2026, DA4), in page order: the
 * placeholder each must keep once (`{names}`, `{count}`, or none) and the site's own English text,
 * shown in the empty box. Same keys as the API's `FOOD_TEXTS`.
 */
export const BUYER_TEXTS = [
  {
    key: 'match',
    placeholder: '{names}',
    site: 'Matches your food preferences: {names}. Check the label.',
  },
  {
    key: 'clash-allergy-contains',
    placeholder: '{names}',
    site: 'Contains {names}, which you marked as an allergy.',
  },
  {
    key: 'clash-allergy-may-contain',
    placeholder: '{names}',
    site: 'May contain {names}, which you marked as an allergy.',
  },
  {
    key: 'clash-preference-contains',
    placeholder: '{names}',
    site: 'Contains {names}, which you avoid.',
  },
  {
    key: 'not-recorded',
    placeholder: null,
    site: 'Allergen information not recorded. Check the label.',
  },
  {
    key: 'checking',
    placeholder: null,
    site: "These details are being checked, so we can't say yet if this suits your food preferences.",
  },
  {
    key: 'unconfirmed',
    placeholder: null,
    site: "We can't confirm this suits your food preferences. Check the label.",
  },
  {
    key: 'unknown',
    placeholder: null,
    site: "We can't check this against your food preferences right now. Check the label.",
  },
  {
    key: 'cart-count',
    placeholder: '{count}',
    site: "{count} items in your cart don't suit your food preferences.",
  },
  {
    key: 'cart-footer',
    placeholder: null,
    site: "Based on the seller's information. Always check the label before eating.",
  },
  {
    key: 'cart-unknown',
    placeholder: null,
    site: "We can't check your cart against your food preferences right now. Check the labels before eating.",
  },
  {
    key: 'cart-line-unknown',
    placeholder: null,
    site: "Can't check this against your food preferences. Check the label.",
  },
] as const satisfies readonly {
  readonly key: string;
  readonly placeholder: '{names}' | '{count}' | null;
  readonly site: string;
}[];

export type BuyerText = (typeof BUYER_TEXTS)[number];
export type TextCode = `food-text-${BuyerText['key']}`;
export const textCodeOf = (text: BuyerText): TextCode => `food-text-${text.key}`;
export const TEXT_CODES: readonly TextCode[] = BUYER_TEXTS.map(textCodeOf);

/** What the page shows in a text box for a stored value (none is an empty box). */
export const textShownOf = (stored: string): string => (stored === TEXT_NONE ? '' : stored);

// The characters the API refuses (settings definitions, `isPlainBusinessText`): controls, invisible
// format characters, separators, surrogates, private-use and unassigned code points, letters that
// render as a blank, and markup characters. U+200C (zero-width non-joiner) stays allowed.
const FORBIDDEN_TEXT =
  /(?!\u200C)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034F\u115F\u1160\u2800\u3164\uFFA0<>]/u;
const STACKED_MARKS = /\p{M}{3,}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/** Why a typed buyer text cannot be saved, or null when it can. */
export type TextProblem = 'too-long' | 'characters' | 'none' | 'placeholder' | 'braces';

/**
 * A buyer text typed in a box as the API stores it: empty is `none`; in NFC, inner runs of spaces
 * become one and both ends are trimmed. Refused when it is too long, holds a character the API
 * refuses, does not keep its placeholder exactly once, or has any other brace.
 */
export function textValueOf(
  text: BuyerText,
  typed: string,
): { readonly value: string } | { readonly problem: TextProblem } {
  const value = typed.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (value === '') return { value: TEXT_NONE };
  if (Array.from(value).length > TEXT_MAX) return { problem: 'too-long' };
  if (
    FORBIDDEN_TEXT.test(value) ||
    STACKED_MARKS.test(value) ||
    value.split(' ').some((word) => LATIN.test(word) && CYRILLIC_OR_GREEK.test(word))
  ) {
    return { problem: 'characters' };
  }
  if (value.toLowerCase() === TEXT_NONE) return { problem: 'none' };
  const parts = text.placeholder === null ? [value] : value.split(text.placeholder);
  if (text.placeholder !== null && parts.length !== 2) return { problem: 'placeholder' };
  if (parts.some((part) => /[{}]/u.test(part))) return { problem: 'braces' };
  return { value };
}
