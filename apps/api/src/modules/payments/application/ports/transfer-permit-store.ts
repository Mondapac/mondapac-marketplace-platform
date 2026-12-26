import type { MarketContext } from '@mondapac/shared-kernel';
import type { TransferPermit } from '../../domain/transfer-permit';

/** `payments.transfer_permits` of one Market: append only. Runs inside the caller's unit of work. */
export interface TransferPermitStore {
  /** The newest permit of a key: a later one replaces it (the bank account changed meanwhile). */
  newestOf(market: MarketContext, instructionKey: string): Promise<TransferPermit | null>;

  insert(market: MarketContext, permit: TransferPermit): Promise<void>;
}

export const TRANSFER_PERMIT_STORE = Symbol('TRANSFER_PERMIT_STORE');
