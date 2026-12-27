import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  CardPaymentFact,
  CardPaymentsOfDayRequest,
  CardRefundFact,
  MoneyCheckDayRequest,
  MoneyCheckNamedRequest,
  MoneyCheckPage,
} from '../../contracts/ordering-money-check.facade';

/** Orders and refunds as the nightly comparison with Stripe reads them, in a read-only unit. */
export interface MoneyCheckReader {
  cardPaymentsOfDay(
    market: MarketContext,
    request: CardPaymentsOfDayRequest,
  ): Promise<MoneyCheckPage<CardPaymentFact>>;
  cardPayments(
    market: MarketContext,
    request: MoneyCheckNamedRequest,
  ): Promise<readonly CardPaymentFact[]>;
  cardRefundsOfDay(
    market: MarketContext,
    request: MoneyCheckDayRequest,
  ): Promise<MoneyCheckPage<CardRefundFact>>;
  cardRefunds(
    market: MarketContext,
    request: MoneyCheckNamedRequest,
  ): Promise<readonly CardRefundFact[]>;
}

export const MONEY_CHECK_READER = Symbol('ORDERING_MONEY_CHECK_READER');
