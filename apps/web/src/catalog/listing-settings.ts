// The storefront's product listing settings (`GET settings/public/storefront-listing`, lazy load
// phase 1): how a listing loads more products and how many. The answer is read again here before
// it reaches a page: a field that is missing or out of range falls back to the safe value, and an
// answer that is not an object means numbered pages (the way every listing worked before).

export const LISTING_STYLES = ['numbered', 'load-more', 'auto'] as const;
export type ListingStyle = (typeof LISTING_STYLES)[number];

export interface ListingSettings {
  readonly style: ListingStyle;
  /** Products per load (a multiple of 12, so every grid width ends on a full row). */
  readonly pageSize: number;
  /** Automatic loads before the Load more button takes over; 0 = never show the button. */
  readonly autoLoads: number;
  /** The most products one page holds before "Next page" opens the next numbered page. */
  readonly maxProducts: number;
}

/** What a listing uses when the settings cannot be read: numbered pages of 24. */
export const FALLBACK_LISTING_SETTINGS: ListingSettings = {
  style: 'numbered',
  pageSize: 24,
  autoLoads: 3,
  maxProducts: 240,
};

const integerIn = (value: unknown, min: number, max: number, step: number): number | undefined =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max &&
  value % step === 0
    ? value
    : undefined;

export function listingSettingsOf(body: unknown): ListingSettings {
  if (typeof body !== 'object' || body === null) return FALLBACK_LISTING_SETTINGS;
  const record = body as Record<string, unknown>;
  const fallback = FALLBACK_LISTING_SETTINGS;
  return {
    style: LISTING_STYLES.find((style) => style === record.style) ?? fallback.style,
    pageSize: integerIn(record.pageSize, 12, 60, 12) ?? fallback.pageSize,
    autoLoads: integerIn(record.autoLoads, 0, 10, 1) ?? fallback.autoLoads,
    maxProducts: integerIn(record.maxProducts, 96, 480, 12) ?? fallback.maxProducts,
  };
}

/** The last page number (counted from page 1) one list may reach by loading more. */
export function maxThroughOf(settings: ListingSettings): number {
  return Math.max(1, Math.floor(settings.maxProducts / settings.pageSize));
}

/** Whether `pageSize` is one a browser may ask the load-more action for. */
export function isListingPageSize(value: unknown): value is number {
  return integerIn(value, 12, 60, 12) !== undefined;
}
