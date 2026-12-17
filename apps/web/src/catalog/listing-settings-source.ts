import 'server-only';
import type { ApiRead } from '../storefront/api.ts';
import { readOnce } from '../storefront/category-tree.ts';
import {
  FALLBACK_LISTING_SETTINGS,
  listingSettingsOf,
  type ListingSettings,
} from './listing-settings.ts';

/**
 * The listing settings of this Market, read once per request. With the API off, or a failed or
 * malformed read, listings stay numbered (a failed read is logged by `apiGet`).
 */
export async function loadListingSettings(
  read: (path: string) => Promise<ApiRead<unknown>> = readOnce,
): Promise<ListingSettings> {
  const answer = await read('settings/public/storefront-listing');
  return answer.kind === 'ok' ? listingSettingsOf(answer.body) : FALLBACK_LISTING_SETTINGS;
}
