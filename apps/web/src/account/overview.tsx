'use client';

import { AccountFrame } from './account-area.tsx';
import { YouAccount } from './you-account.tsx';
import { YouProfile, YouQuickButtons } from './you-header.tsx';
import { YouOrders } from './you-orders.tsx';

/**
 * The account home, the "You" hub (option D, john 6 Dec 2026): the profile with its low cover,
 * the quick buttons (Credit among them while the buyer has credit), the "Your orders" row and the
 * "Your account" grid, with Log out below it on a phone and tablet. Buy again and Stores you
 * follow come in PR 2; the sections are separate components so each PR adds one line here.
 */
export function AccountOverview() {
  return (
    <AccountFrame title={null}>
      <YouProfile />
      <YouQuickButtons />
      <YouOrders />
      <YouAccount />
    </AccountFrame>
  );
}
