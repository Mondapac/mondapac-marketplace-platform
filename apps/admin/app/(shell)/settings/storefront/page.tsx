import { redirect } from 'next/navigation';
import { requireSession } from '../../../../src/server/session.ts';
import { LISTING_VIEW_PERMISSION } from '../../../../src/storefront-listing/types.ts';
import { APPEARANCE_VIEW_PERMISSION } from '../../../../src/appearance/types.ts';

/** Settings › Storefront opens on its first tab the admin may see. */
export default async function StorefrontSettingsPage() {
  const gate = await requireSession();
  const keys = gate.kind === 'unavailable' ? [] : gate.session.permissionKeys;
  const listingsOnly =
    !keys.includes(APPEARANCE_VIEW_PERMISSION) && keys.includes(LISTING_VIEW_PERMISSION);
  redirect(listingsOnly ? '/settings/storefront/listings' : '/settings/storefront/appearance');
}
