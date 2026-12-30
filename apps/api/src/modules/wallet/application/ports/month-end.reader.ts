import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CreditMonth } from '../../contracts/month-end.contract';

/** The read behind the month end facade, in a read-only unit of the caller and of its Market only. */
export interface CreditMonthReader {
  creditMonth(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    zone: string,
  ): Promise<CreditMonth>;
}

export const CREDIT_MONTH_READER = Symbol('wallet.CreditMonthReader');
