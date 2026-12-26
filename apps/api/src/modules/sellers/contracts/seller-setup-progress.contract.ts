import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { SellersUnavailable, SellersValidationFailed } from './sellers.facade';

/** When a seller first did each part of becoming a seller; null = not yet. Times only. */
export interface SellerSetupProgress {
  readonly businessAt: Temporal.Instant | null;
  readonly storeAt: Temporal.Instant | null;
  readonly addressAt: Temporal.Instant | null;
  /** The first time the details were sent for review, also when they were taken back. */
  readonly submittedAt: Temporal.Instant | null;
  readonly approvedAt: Temporal.Instant | null;
}

/** The most sellers one call may name (as every batch read of `sellers`). */
export const MAX_SETUP_PROGRESS_IDS = 100;

/**
 * What reporting reads of `sellers` for the seller sign-up funnel (seller sign-up 4.2). Rule
 * `system`. A seller without a file in the Market is absent. A failed read is
 * `sellers.unavailable` for the whole call.
 */
export interface SellerSetupProgressReader {
  setupProgressOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, SellerSetupProgress>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  >;
}

/** Nest token of the {@link SellerSetupProgressReader}, provided and exported by `SellersModule`. */
export const SELLER_SETUP_PROGRESS = Symbol('SELLER_SETUP_PROGRESS');
