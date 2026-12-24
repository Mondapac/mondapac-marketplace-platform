'use client';

import { AccountFrame } from './account-area.tsx';
import { YouClub } from './club/you-club.tsx';
import { YouBuyAgain } from './you-buy-again.tsx';
import { YouProfile, YouQuickButtons } from './you-header.tsx';
import { YouOrders } from './you-orders.tsx';
import { YouStores } from './you-stores.tsx';

/**
 * The account home, the "You" hub (option D, john 6 Dec 2026): the profile with its low cover,
 * the quick buttons (Credit among them while the buyer has credit), the club card while the buyer
 * club is on, the "Your orders" row and the "Buy again" and "Stores you follow" rows. The rail and
 * the account panel carry the account pages and Log out, so the page has no second list of them.
 * Each section is its own component, so a PR adds one line here.
 */
export function AccountOverview() {
  return (
    <AccountFrame title={null}>
      <YouProfile />
      <YouQuickButtons />
      <YouClub />
      <YouOrders />
      <YouBuyAgain />
      <YouStores />
    </AccountFrame>
  );
}
