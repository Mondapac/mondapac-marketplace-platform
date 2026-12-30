import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { CommissionPayoutsMonthEndFacade } from '../../commission-payouts';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { WalletMonthEndFacade } from '../../wallet';
import type { MonthEndSources } from '../application/ports/month-end-sources';
import { marketDayOf, parseMarketDay } from '../domain/facts';
import { daysOf, type MonthEndWindow } from '../domain/month-end';

/** The value of a facade's answer; a refusal ends the build. */
function answered<T>(read: Result<T, { readonly code: string }>, owner: string): T {
  if (!read.ok) throw new Error(`month end: ${owner} answered ${read.error.code}`);
  return read.value;
}

/** {@link MonthEndSources} on the month end facades of commission-payouts and wallet (rule `system`). */
export class FacadeMonthEndSources implements MonthEndSources {
  constructor(
    private readonly payouts: CommissionPayoutsMonthEndFacade,
    private readonly wallet: WalletMonthEndFacade,
    private readonly sellers: Pick<SellersFacade, 'adminSellerNames' | 'sellerSummaries'>,
  ) {}

  async sellerBooks(context: CallContext, { from, to }: MonthEndWindow, zone: string) {
    const read = await this.payouts.sellerBooks(context, { from, to });
    if (!read.ok && read.error.code === 'too-large') return null;
    const books = answered(read, 'commission-payouts');
    return {
      ...books,
      payouts: books.payouts.map(({ postedAt, ...row }) => ({
        ...row,
        day: marketDayOf(postedAt, zone),
      })),
    };
  }

  async credit(context: CallContext, { from, to }: MonthEndWindow, zone: string) {
    const { opening, movements, closing } = answered(
      await this.wallet.creditMonth(context, { from, to, zone }),
      'wallet',
    );
    const byCurrency = (rows: typeof opening) =>
      new Map(rows.map(({ currency, amount }) => [currency, amount]));
    return {
      opening: byCurrency(opening),
      movements: movements.map((row) => ({ ...row, day: parseMarketDay(row.day) })),
      closing: byCurrency(closing),
    };
  }

  async checks(context: CallContext, window: MonthEndWindow) {
    const { firstDay, lastDay } = window;
    const { names, rows, sellersWithOpenDifferences } = answered(
      await this.payouts.checks(context, { firstDay, lastDay }),
      'commission-payouts',
    );
    const found = new Map(rows.map((row) => [`${row.day}|${row.check}`, row]));
    return {
      rows: daysOf(window).flatMap((day) =>
        names.map((check) => ({
          ...(found.get(`${day}|${check}`) ?? {
            ...{ check, state: 'not-run' as const, compared: null, found: null },
          }),
          day,
        })),
      ),
      openDifferences: new Set(sellersWithOpenDifferences),
    };
  }

  async storeNames(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const names = await readAdminStoreNames(this.sellers, context, sellerIds);
    // Names are not in the digest: a package without them would never be made again.
    if (names === 'unavailable') throw new Error('month end: sellers did not answer');
    return new Map([...names].flatMap(([id, name]) => (name === null ? [] : [[id, name]])));
  }
}
