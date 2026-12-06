'use client';

import { AccountFrame } from './account-area.tsx';
import { AccountMenuList } from './account-menu-list.tsx';
import { YouProfile, YouQuickButtons } from './you-header.tsx';
import { YouOrders } from './you-orders.tsx';

/**
 * The account home, the "You" hub (option D, john 6 Dec 2026): the profile with its low cover,
 * the quick buttons and the "Your orders" row. On a phone and tablet the menu list with Log out
 * follows (the "Your account" grid replaces it in PR 3). Buy again and Stores you follow come in
 * PR 2; the sections are separate components so those PRs add one line each here.
 */
export function AccountOverview() {
  return (
    <AccountFrame title={null}>
      <YouProfile />
      <YouQuickButtons />
      <YouOrders />
      <AccountMenuList />
    </AccountFrame>
  );
}
