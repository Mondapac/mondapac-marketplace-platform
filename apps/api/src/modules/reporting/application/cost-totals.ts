import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CouponOrderUse } from '../../promotions';
import { codeTotalsOf, type DiscountTotals } from '../domain/discount-cost';
import { windowOf } from '../domain/period';
import type { KpiFailure } from './admin-kpi-flow';
import { readRows, type MarketingDependencies, type MarketingScope } from './marketing-flow';
import type { DiscountSources } from './ports/discount-sources';
import type { MarketingReader, RecordedTotals } from './ports/discount-use-store';

export interface CostTotalsDependencies extends Pick<
  MarketingDependencies,
  'unitOfWork' | 'reader'
> {
  /** What needs a code, and promotions' own totals while the older uses are still being read. */
  readonly sources: DiscountSources;
}

export interface CostTotals {
  readonly current: DiscountTotals;
  readonly previous: DiscountTotals;
  /** The totals are of reporting's own rows, so what refunds gave back is known. */
  readonly recorded: boolean;
}

const withCodes = (
  { promotions, ...totals }: RecordedTotals,
  kinds: Parameters<typeof codeTotalsOf>[1],
): DiscountTotals => ({ ...totals, codes: codeTotalsOf(promotions, kinds) });

/**
 * What the discounts of the period and of the one before came to: the one source of the Marketing
 * cost card and of the Coupons card, so their figures cannot differ. From reporting's own rows, and
 * from promotions until those hold the older uses.
 */
export async function costTotals(
  deps: CostTotalsDependencies,
  context: CallContext,
  { period, currency, zone }: MarketingScope,
): Promise<Result<CostTotals, KpiFailure>> {
  const { market } = context;
  const rows = await readRows(deps, context, async (reader) =>
    (await reader.historyRead(market))
      ? Promise.all([
          reader.discountTotals(market, currency, period.current),
          reader.discountTotals(market, currency, period.previous),
        ])
      : null,
  );
  if (rows !== null) {
    const [current, previous] = rows;
    const keys = new Set([...current.promotions, ...previous.promotions].map((row) => row.key));
    const kinds = await deps.sources.codeKinds(context, [...keys]);
    if (!kinds.ok) return err(kinds.error);
    return ok({
      current: withCodes(current, kinds.value),
      previous: withCodes(previous, kinds.value),
      recorded: true,
    });
  }
  const [current, previous] = await Promise.all([
    deps.sources.totalsOf(context, currency, windowOf(period.current, zone)),
    deps.sources.totalsOf(context, currency, windowOf(period.previous, zone)),
  ]);
  if (!current.ok) return err(current.error);
  if (!previous.ok) return err(previous.error);
  return ok({ current: current.value, previous: previous.value, recorded: false });
}

/**
 * What these coupon uses came to, from the same rows as the cost, so never more than their row of it.
 * Until reporting's own rows are complete (`recorded` false) it is promotions' own amount.
 */
export async function couponUseTotals(
  deps: Pick<MarketingDependencies, 'unitOfWork'> & {
    readonly reader: Pick<MarketingReader, 'costOfUses'>;
  },
  context: CallContext,
  { period, currency }: MarketingScope,
  uses: readonly CouponOrderUse[],
  recorded: boolean,
): Promise<{ readonly uses: number; readonly amount: bigint }> {
  if (recorded && uses.length > 0) {
    return readRows(deps, context, (reader) =>
      reader.costOfUses(context.market, currency, period.current, uses),
    );
  }
  return { uses: uses.length, amount: uses.reduce((sum, use) => sum + use.amount, 0n) };
}
