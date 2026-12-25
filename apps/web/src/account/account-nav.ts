'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { readToReview } from '../reviews/reviews-api.ts';
import type { IconName } from '../icons/icon-paths.tsx';
import { useStore } from '../shell/store-context.tsx';

/** The account pages, in menu order (the rail and the phone and tablet account panel). */
export const ACCOUNT_NAV: readonly {
  readonly key:
    | 'overview'
    | 'orders'
    | 'rewards'
    | 'addresses'
    | 'lists'
    | 'stores'
    | 'reviews'
    | 'notifications'
    | 'settings';
  readonly href: string;
  readonly icon: IconName;
}[] = [
  { key: 'overview', href: '/account', icon: 'dash' },
  { key: 'orders', href: '/account/orders', icon: 'receipt' },
  { key: 'rewards', href: '/account/rewards', icon: 'gift' },
  { key: 'addresses', href: '/account/addresses', icon: 'pin' },
  { key: 'lists', href: '/account/lists', icon: 'heart' },
  { key: 'stores', href: '/account/stores', icon: 'store' },
  { key: 'reviews', href: '/account/reviews', icon: 'chat' },
  // What happened to the buyer's reviews (reviews v2 phase 5), with the unread count beside it.
  { key: 'notifications', href: '/account/notifications', icon: 'bell' },
  { key: 'settings', href: '/account/settings', icon: 'gear' },
];

/**
 * The entries to show: Reviews only while the Market's reviews are open (the page itself says
 * "not open yet" otherwise, so the menu never leads to a dead end); Notifications and Rewards for a
 * live signed-in buyer, with the buyer club on or off (its page opens from Rewards). The answer is read
 * once a minute at most, for the rail, the drawer and the phone menu together.
 */
export function useAccountNav(): typeof ACCOUNT_NAV {
  const { live, customer } = useStore();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!live || customer === null) {
      setOpen(false);
      return;
    }
    let current = true;
    void reviewsAreOpen().then((answer) => {
      if (current) setOpen(answer);
    });
    return () => {
      current = false;
    };
  }, [live, customer]);
  // Notifications and Rewards only for a live signed-in buyer (the sample store has none to show).
  const signedIn = live && customer !== null;
  return ACCOUNT_NAV.filter(
    (item) =>
      (item.key !== 'reviews' || open) &&
      (item.key !== 'notifications' || signedIn) &&
      (item.key !== 'rewards' || signedIn),
  );
}

let openRead: { readonly at: number; readonly answer: Promise<boolean> } | null = null;

/** Whether reviews are open: the buyer's own list answers (404 `reviews.disabled` when off). */
function reviewsAreOpen(): Promise<boolean> {
  const now = Date.now();
  if (openRead === null || now - openRead.at > 60_000) {
    openRead = {
      at: now,
      answer: readToReview().then((result) => result.kind === 'ok'),
    };
  }
  return openRead.answer;
}

/** Forgets the stored answer (tests; sign-out). */
export function forgetReviewsOpen(): void {
  openRead = null;
}

const UNDER_REWARDS: ReadonlySet<string> = new Set([
  '/account/club',
  '/account/credit',
  '/account/invite',
  '/account/rewards/history',
]);

/**
 * The menu entry of the current page: an order's details belong to Orders, and the club's page,
 * Store credit, Invite friends and the rewards history, which have no entry of their own, to Rewards.
 */
export function useAccountCurrent(): string | undefined {
  const path = usePathname();
  if (path.startsWith('/account/orders')) return '/account/orders';
  if (UNDER_REWARDS.has(path)) return '/account/rewards';
  return ACCOUNT_NAV.find((n) => n.href === path)?.href;
}

/**
 * Log out: the session ends (live: the API sign-out) and the log-in page shows (the account
 * overview signed out).
 */
export function useLogOut(): () => void {
  const router = useRouter();
  const { signOut, setAccountOpen } = useStore();
  return useCallback(() => {
    setAccountOpen(false);
    void signOut().then((done) => {
      if (done) router.push('/account');
    });
  }, [router, signOut, setAccountOpen]);
}
