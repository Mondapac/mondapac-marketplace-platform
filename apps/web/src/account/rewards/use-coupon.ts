'use client';

import { useRouter } from 'next/navigation';
import { useStore } from '../../shell/store-context.tsx';
import type { MyCoupon } from './rewards-api.ts';

/**
 * Choosing a coupon for the next order: it takes the place of the code or coupon chosen before (one
 * per order), and the cart's next price from the server says what it gives. Then on to the cart, or,
 * with nothing in it, to the shop it is good at, else to the offers. `toStore`: to that shop first.
 */
export function useChooseCoupon(
  timeZone: string | null,
): (coupon: MyCoupon, options?: { readonly toStore?: boolean }) => void {
  const router = useRouter();
  const { cart, setDiscount } = useStore();
  return (coupon, { toStore = false } = {}) => {
    const { use, code, reward, cap, endsAt, limitedItems, store } = coupon;
    setDiscount({
      code: use,
      percentOff: 0,
      // Without a time zone the cart writes no day; whether the coupon still counts is the server's to say.
      coupon: {
        use,
        code,
        reward,
        cap,
        endsAt: timeZone === null ? null : endsAt,
        timeZone: timeZone ?? 'UTC',
        limitedItems,
      },
    });
    const shop = store === null ? '/offers' : `/s/${encodeURIComponent(store.slug)}`;
    router.push(Object.keys(cart).length > 0 && !(toStore && store !== null) ? '/cart' : shop);
  };
}
