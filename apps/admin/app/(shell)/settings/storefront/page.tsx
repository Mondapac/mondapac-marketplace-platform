import { redirect } from 'next/navigation';
import { MENU_READ_PERMISSION } from '../../../../src/content/mega-menus/menu-types.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { LISTING_VIEW_PERMISSION } from '../../../../src/storefront-listing/types.ts';
import { APPEARANCE_VIEW_PERMISSION } from '../../../../src/appearance/types.ts';
import { SEO_VIEW_PERMISSION } from '../../../../src/seo/types.ts';
import {
  SEARCH_SETTINGS_VIEW_PERMISSION,
  SITE_SEARCH_HREF,
} from '../../../../src/site-search/types.ts';
import { SOCIAL_MEDIA_VIEW_PERMISSION } from '../../../../src/social-media/types.ts';

// The pages of Settings › Storefront in menu order (Product listings is a tab of Appearance), each
// with the permission that lets an admin see it.
const TABS_IN_ORDER = [
  { permission: APPEARANCE_VIEW_PERMISSION, href: '/settings/storefront/appearance' },
  { permission: LISTING_VIEW_PERMISSION, href: '/settings/storefront/listings' },
  { permission: SEO_VIEW_PERMISSION, href: '/settings/storefront/seo' },
  { permission: MENU_READ_PERMISSION, href: '/settings/storefront/mega-menu' },
  { permission: SOCIAL_MEDIA_VIEW_PERMISSION, href: '/settings/storefront/social-media' },
  { permission: SEARCH_SETTINGS_VIEW_PERMISSION, href: SITE_SEARCH_HREF },
] as const;

/** Settings › Storefront opens on its first page the admin may see (Appearance when none). */
export default async function StorefrontSettingsPage() {
  const gate = await requireSession();
  const keys = gate.kind === 'unavailable' ? [] : gate.session.permissionKeys;
  const first = TABS_IN_ORDER.find((tab) => keys.includes(tab.permission));
  redirect(first?.href ?? '/settings/storefront/appearance');
}
