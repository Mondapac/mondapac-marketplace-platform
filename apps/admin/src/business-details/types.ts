// Answers and keys of the Market's Business details routes (apps/api settings module; footer
// management phase 4). The panel follows what the API answers and checks first only so that a typo
// never leaves the page; the API checks every value again.

export const BUSINESS_DETAILS_VIEW_PERMISSION = 'settings.business-details.view';
export const BUSINESS_DETAILS_MANAGE_PERMISSION = 'settings.business-details.manage';

export const BUSINESS_DETAILS_PATH = 'settings/admin/business-details';
export const BUSINESS_DETAILS_HREF = '/settings/business-details';

export const LEGAL_NAME_CODE = 'business-legal-name';
export const TRADING_NAME_CODE = 'business-trading-name';
export const ABN_CODE = 'company-abn';
export const STREET_CODE = 'business-address-street';
export const CITY_CODE = 'business-address-city';
export const STATE_CODE = 'business-address-state';
export const POSTCODE_CODE = 'business-address-postcode';
export const COUNTRY_CODE = 'business-address-country';

/** Every field in the page's order. */
export const CODES = [
  LEGAL_NAME_CODE,
  TRADING_NAME_CODE,
  ABN_CODE,
  STREET_CODE,
  CITY_CODE,
  STATE_CODE,
  POSTCODE_CODE,
  COUNTRY_CODE,
] as const;
export type Code = (typeof CODES)[number];

/** What the API stores for a field that is not set. */
export const NONE = 'none';

/** The longest text each free-text field takes, in characters, as the API checks. */
export const TEXT_MAX: Readonly<Partial<Record<Code, number>>> = {
  [LEGAL_NAME_CODE]: 150,
  [TRADING_NAME_CODE]: 100,
  [STREET_CODE]: 100,
  [CITY_CODE]: 60,
  [STATE_CODE]: 30,
};

export interface BusinessSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
}

export interface BusinessDetailsAnswer {
  readonly settings: readonly BusinessSetting[];
}

/** One row of an answer, or `none` at version 0 when the API did not name it. */
export function settingOf(answer: BusinessDetailsAnswer, code: string): BusinessSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: NONE,
      version: 0,
      updatedAt: null,
    }
  );
}

/** What the page shows in a text box for a stored value (none is an empty box). */
export const shownOf = (stored: string): string => (stored === NONE ? '' : stored);

// The characters the API refuses (settings definitions, `isPlainBusinessText`): controls, invisible
// format characters, line and paragraph separators, surrogates, private-use and unassigned code
// points, letters that render as a blank, and markup characters. U+200C (zero-width non-joiner)
// stays allowed: Persian needs it.
const FORBIDDEN_TEXT =
  /(?!\u200C)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034F\u115F\u1160\u2800\u3164\uFFA0<>]/u;
const STACKED_MARKS = /\p{M}{3,}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * Text typed in a box as the API stores it: empty is `none`; in NFC, inner runs of spaces become
 * one and both ends are trimmed. Null when it is too long, holds a character the API refuses,
 * stacks more than two combining marks, mixes Latin with Cyrillic or Greek letters in one word, or
 * is any spelling of `none` (which reads as "not set").
 */
export function textValueOf(code: Code, typed: string): string | null {
  const text = typed.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (text === '') return NONE;
  const max = TEXT_MAX[code] ?? 0;
  if (
    Array.from(text).length > max ||
    FORBIDDEN_TEXT.test(text) ||
    STACKED_MARKS.test(text) ||
    text.split(' ').some((word) => LATIN.test(word) && CYRILLIC_OR_GREEK.test(word))
  ) {
    return null;
  }
  return text.toLowerCase() === NONE ? null : text;
}

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** An ABN typed with or without spaces as eleven digits with valid check digits; else null. */
export function abnValueOf(typed: string): string | null {
  const text = typed.replace(/\s+/g, '');
  if (text === '') return NONE;
  if (!/^[0-9]{11}$/.test(text)) return null;
  const digits = [...text].map(Number);
  digits[0] = digits[0]! - 1;
  const sum = digits.reduce((total, digit, index) => total + digit * ABN_WEIGHTS[index]!, 0);
  return sum % 89 === 0 ? text : null;
}

/** Eleven digits as the usual `12 345 678 901`; anything else as it is. */
export function abnShown(stored: string): string {
  const text = shownOf(stored);
  return /^[0-9]{11}$/.test(text)
    ? `${text.slice(0, 2)} ${text.slice(2, 5)} ${text.slice(5, 8)} ${text.slice(8)}`
    : text;
}

/**
 * A postcode: 3 to 12 Latin letters, digits, spaces or hyphens, starting and ending with a letter
 * or digit; stored in capitals. `none` is refused (it reads as "not set").
 */
export function postcodeValueOf(typed: string): string | null {
  const text = typed.trim().toUpperCase();
  if (text === '') return NONE;
  if (text === NONE.toUpperCase()) return null;
  return /^(?=.{3,12}$)[A-Z0-9](?:[A-Z0-9 -]*[A-Z0-9])?$/.test(text) ? text : null;
}

/**
 * A country as its two-letter ISO code, typed in any case and stored in capitals; only a code the
 * browser can name (as the API checks), so `XX` is refused.
 */
export function countryValueOf(typed: string): string | null {
  const text = typed.trim().toUpperCase();
  if (text === '') return NONE;
  if (!/^[A-Z]{2}$/.test(text) || ['ZZ', 'EU', 'UN'].includes(text)) return null;
  try {
    // Only whether the code has a name is asked, as the API does; the name is never shown.
    // eslint-disable-next-line no-restricted-syntax
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    return names.of(text) === undefined ? null : text;
  } catch {
    return null;
  }
}

/** The draft's value as the API takes it, or null when it is not allowed. */
export function sentValueOf(code: Code, typed: string): string | null {
  switch (code) {
    case ABN_CODE:
      return abnValueOf(typed);
    case POSTCODE_CODE:
      return postcodeValueOf(typed);
    case COUNTRY_CODE:
      return countryValueOf(typed);
    default:
      return textValueOf(code, typed);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The row's `review` flag when it is well formed; nothing otherwise (no note is then asked). */
function reviewOf(value: unknown): Pick<BusinessSetting, 'review'> | Record<string, never> {
  if (!isRecord(value) || typeof value['reviewed'] !== 'boolean') return {};
  return {
    review: {
      reviewed: value['reviewed'],
      risk: typeof value['risk'] === 'string' ? value['risk'] : '',
    },
  };
}

/** The settings answer checked: rows with a code, a text value and a whole version; else null. */
export function businessDetailsAnswerOf(value: unknown): BusinessDetailsAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: BusinessSetting[] = [];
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
      ...reviewOf(row['review']),
    });
  }
  return { settings: rows };
}
