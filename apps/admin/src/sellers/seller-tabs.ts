import { BLOG_ACCESS_PERMISSION } from './blog-access-types.ts';
import { SELLER_ACTIVITY_PERMISSION } from './activity/activity-types.ts';
import { ACTIVITIES_VIEW_PERMISSION } from './activities-types.ts';
import { SELLER_VIEW_PERMISSION } from './health-types.ts';
import { SETTINGS_EDIT_PERMISSION } from './review-types.ts';
import { DELIVERY_VIEW_PERMISSION } from '../delivery-settings/types.ts';
import { MEMBERSHIPS_VIEW_PERMISSION } from '../memberships/types.ts';
import { HOLD_VIEW_PERMISSION, TERMS_VIEW_PERMISSION } from '../payouts/seller-types.ts';
import { REFUND_LIMITS_VIEW_PERMISSION } from '../refund-limits/types.ts';
import { SETTLEMENT_VIEW_PERMISSION } from '../commission/types.ts';
import { OWNER_VIEW_PERMISSION } from './owner-types.ts';

/**
 * The tabs of the admin seller page (seller page v2, phase 2). A closed list: `?tab=` with any
 * other value opens the default tab. The last tab, Activity, needs its own protected key.
 */
export const SELLER_TABS = [
  'overview',
  'business',
  'selling',
  'money',
  'plan',
  'owner',
  'activity',
] as const;
export type SellerTab = (typeof SELLER_TABS)[number];

/** Whether a role has something to see on a tab; a tab with nothing for the role is not offered. */
export function tabVisible(tab: SellerTab, keys: readonly string[]): boolean {
  const has = (...wanted: readonly string[]) => wanted.some((key) => keys.includes(key));
  switch (tab) {
    case 'overview':
    case 'business':
      return true;
    case 'selling':
      return has(
        ACTIVITIES_VIEW_PERMISSION,
        DELIVERY_VIEW_PERMISSION,
        REFUND_LIMITS_VIEW_PERMISSION,
        SELLER_VIEW_PERMISSION,
        SETTINGS_EDIT_PERMISSION,
      );
    case 'money':
      return has(SETTLEMENT_VIEW_PERMISSION, TERMS_VIEW_PERMISSION, HOLD_VIEW_PERMISSION);
    case 'plan':
      return has(
        MEMBERSHIPS_VIEW_PERMISSION,
        SETTINGS_EDIT_PERMISSION,
        SELLER_VIEW_PERMISSION,
        BLOG_ACCESS_PERMISSION,
      );
    case 'owner':
      return has(OWNER_VIEW_PERMISSION);
    case 'activity':
      return has(SELLER_ACTIVITY_PERMISSION);
  }
}

/**
 * The tab to open: the requested one when it is in the list and the role may see it, otherwise
 * the default: Business details while an application waits for a decision or was rejected,
 * Overview for everyone else.
 */
export function resolveTab(
  requested: string | string[] | undefined,
  keys: readonly string[],
  access: string,
): SellerTab {
  const raw = Array.isArray(requested) ? requested[0] : requested;
  const found = SELLER_TABS.find((tab) => tab === raw);
  if (found !== undefined && tabVisible(found, keys)) return found;
  return access === 'pending' || access === 'rejected' ? 'business' : 'overview';
}
