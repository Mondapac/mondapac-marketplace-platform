import type { OrderingMoneyCheckFacade } from '../../ordering';
import type { PaymentsDependencies } from './payments-dependencies';
import type { StripeMoneyReader } from './ports/stripe-money-reader';

/** What the money check needs beside what every payments use case has. */
export interface MoneyCheckDependencies extends PaymentsDependencies {
  readonly stripeMoney: StripeMoneyReader;
  /** The orders and refunds of ordering's books. */
  readonly orderMoney: OrderingMoneyCheckFacade;
}
