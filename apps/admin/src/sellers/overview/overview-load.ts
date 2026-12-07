import { redirect } from 'next/navigation';
import { serverGet } from '../../server/server-fetch.ts';
import type { CommissionRate, Ledger } from '../../commission/types.ts';
import { SETTLEMENT_VIEW_PERMISSION } from '../../commission/types.ts';
import { aiAccessOf, aiAccessPath } from '../ai-access-types.ts';
import { blogAccessOf, blogAccessPath } from '../blog-access-types.ts';
import { healthPath, SELLER_VIEW_PERMISSION, type SellerHealthRead } from '../health-types.ts';
import {
  MEMBERSHIPS_VIEW_PERMISSION,
  sellerMembershipPath,
  type SellerMembership,
} from '../../memberships/types.ts';
import { flagsOf, flagsPath } from '../../offer-review/standing.ts';
import {
  HOLD_VIEW_PERMISSION,
  TERMS_VIEW_PERMISSION,
  type PayoutTerms,
} from '../../payouts/seller-types.ts';
import { VIEW_PERMISSION as ORDERS_VIEW_PERMISSION } from '../../orders/types.ts';
import {
  holdsCountPath,
  ordersTotalPath,
  ratingPath,
  type HoldsCount,
  type OrdersTotal,
  type OverviewData,
  type SellerRatingSummary,
} from './overview-types.ts';

/** One read that fails alone: null when the role may not read it or the read did not succeed. */
async function part<T>(allowed: boolean, path: string, anonymous = false): Promise<T | null> {
  if (!allowed) return null;
  const read = await serverGet<T>(path, { anonymous, timeoutMs: 8000 });
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/**
 * Everything the Overview tab shows (seller page v2, phase 3), read in parallel. Each panel's read
 * needs its own permission and fails alone, so a role sees the panels it may and one failing read
 * never takes the tab down.
 */
export async function loadOverview(
  sellerId: string,
  keys: readonly string[],
): Promise<OverviewData> {
  const has = (key: string): boolean => keys.includes(key);
  const [health, ledger, rate, terms, holds, rating, orders, membership, flags, ai, blog] =
    await Promise.all([
      part<SellerHealthRead>(has(SELLER_VIEW_PERMISSION), healthPath(sellerId)),
      part<Ledger>(
        has(SETTLEMENT_VIEW_PERMISSION),
        `commission-payouts/admin/sellers/${sellerId}/ledger?limit=1`,
      ),
      part<CommissionRate>(
        has(SETTLEMENT_VIEW_PERMISSION),
        `commission-payouts/admin/sellers/${sellerId}/commission-rate`,
      ),
      part<PayoutTerms>(
        has(TERMS_VIEW_PERMISSION),
        `commission-payouts/admin/sellers/${sellerId}/payout-terms`,
      ),
      part<HoldsCount>(has(HOLD_VIEW_PERMISSION), holdsCountPath(sellerId)),
      part<SellerRatingSummary>(true, ratingPath(sellerId), true),
      part<OrdersTotal>(has(ORDERS_VIEW_PERMISSION), ordersTotalPath(sellerId)),
      part<SellerMembership>(has(MEMBERSHIPS_VIEW_PERMISSION), sellerMembershipPath(sellerId)),
      part<unknown>(has(SELLER_VIEW_PERMISSION), flagsPath(sellerId)),
      part<unknown>(has(SELLER_VIEW_PERMISSION), aiAccessPath(sellerId)),
      part<unknown>(has(SELLER_VIEW_PERMISSION), blogAccessPath(sellerId)),
    ]);
  return {
    health,
    money:
      ledger === null
        ? null
        : {
            currency: ledger.currency,
            sales: ledger.totals.sales,
            commission: ledger.totals.commission,
          },
    terms,
    activeHolds: holds === null ? null : holds.counts.active,
    rate,
    rating,
    ordersTotal: orders?.total ?? null,
    plan: membership?.plan ?? null,
    trusted: flags === null ? null : (flagsOf(flags)?.trusted.on ?? null),
    aiOn: ai === null ? null : (aiAccessOf(ai)?.enabled ?? null),
    blogOn: blog === null ? null : (blogAccessOf(blog)?.enabled ?? null),
  };
}
