import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  CapturedPaymentsPage,
  CapturedPaymentsRequest,
} from '../../contracts/ordering.facade';

/** The orders whose payment was captured, keyset-paged by id. Runs in a read-only unit. */
export interface CapturedPaymentsReader {
  capturedPayments(
    market: MarketContext,
    request: CapturedPaymentsRequest,
  ): Promise<CapturedPaymentsPage>;
}

export const CAPTURED_PAYMENTS_READER = Symbol('CAPTURED_PAYMENTS_READER');
