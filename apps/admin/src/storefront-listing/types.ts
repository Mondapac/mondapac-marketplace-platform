// Answers and keys of the Market's Product listings routes (apps/api settings module; lazy load,
// phase 1). The panel follows what the API answers and checks first only so that a typo never
// leaves the page; the API checks every value again.

export const LISTING_VIEW_PERMISSION = 'settings.storefront-listing.view';
export const LISTING_MANAGE_PERMISSION = 'settings.storefront-listing.manage';

export const LISTING_PATH = 'settings/admin/storefront-listing';

export const STYLE_CODE = 'storefront-listing-style';
export const PAGE_SIZE_CODE = 'storefront-listing-page-size';
export const AUTO_LOADS_CODE = 'storefront-listing-auto-loads';
export const MAX_PRODUCTS_CODE = 'storefront-listing-max-products';

export const CODES: readonly string[] = [
  STYLE_CODE,
  PAGE_SIZE_CODE,
  AUTO_LOADS_CODE,
  MAX_PRODUCTS_CODE,
];

export const STYLES = ['numbered', 'load-more', 'auto'] as const;
export type ListingStyle = (typeof STYLES)[number];

/** 12 to 60 in steps of 12, so rows of 2, 3, 4 and 6 columns are always full. */
export const PAGE_SIZES = [12, 24, 36, 48, 60] as const;
export const AUTO_LOADS_MAX = 10;
export const MAX_PRODUCTS_MIN = 96;
export const MAX_PRODUCTS_MAX = 480;
export const STEP = 12;

const DEFAULTS: Readonly<Record<string, string>> = {
  [STYLE_CODE]: 'auto',
  [PAGE_SIZE_CODE]: '24',
  [AUTO_LOADS_CODE]: '3',
  [MAX_PRODUCTS_CODE]: '240',
};

export interface ListingSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
}

export interface ListingAnswer {
  readonly settings: readonly ListingSetting[];
}

/** One row of an answer, or its launch default when the API did not name it. */
export function settingOf(answer: ListingAnswer, code: string): ListingSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? '',
      version: 0,
      updatedAt: null,
    }
  );
}

/** A whole number typed in the page as the API stores it, or null when it is not allowed. */
export function integerValueOf(code: string, typed: string): string | null {
  const text = typed.trim();
  if (!/^[0-9]{1,4}$/.test(text)) return null;
  const n = Number(text);
  if (code === AUTO_LOADS_CODE) return n <= AUTO_LOADS_MAX ? String(n) : null;
  if (code === PAGE_SIZE_CODE)
    return (PAGE_SIZES as readonly number[]).includes(n) ? String(n) : null;
  if (code === MAX_PRODUCTS_CODE) {
    return n >= MAX_PRODUCTS_MIN && n <= MAX_PRODUCTS_MAX && n % STEP === 0 ? String(n) : null;
  }
  return null;
}

/** The draft's value as the API takes it, or null when it is not allowed. */
export function sentValue(code: string, typed: string): string | null {
  if (code === STYLE_CODE) return (STYLES as readonly string[]).includes(typed) ? typed : null;
  return integerValueOf(code, typed);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function reviewOf(value: unknown): Pick<ListingSetting, 'review'> | Record<string, never> {
  if (!isRecord(value) || typeof value['reviewed'] !== 'boolean') return {};
  return {
    review: {
      reviewed: value['reviewed'],
      risk: typeof value['risk'] === 'string' ? value['risk'] : '',
    },
  };
}

/** The settings answer checked: rows with a code, a text value and a whole version; else null. */
export function listingAnswerOf(value: unknown): ListingAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: ListingSetting[] = [];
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
