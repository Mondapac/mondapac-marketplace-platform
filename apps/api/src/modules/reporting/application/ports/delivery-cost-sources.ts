import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { DeliveryCostSource } from '../../domain/delivery-cost';
import type { SourcePage, SourceUnavailable, SourceWindow } from './report-sources';

/** The most seller orders one call reads (the smallest limit of the owners' facades). */
export const DELIVERY_BATCH = 100;

/** A window with both ends: the nightly reconcile's. */
export interface ClosedWindow {
  readonly from: NonNullable<SourceWindow['from']>;
  readonly to: SourceWindow['to'];
}

/** The owners' change lists the nightly reconcile reads, in the order they are read. */
export const DELIVERY_CHANGE_LISTS = ['orders', 'couriers', 'refunds'] as const;
export type DeliveryChangeList = (typeof DELIVERY_CHANGE_LISTS)[number];

/** One page of seller order ids; `next` is the owner's own cursor (a refund's id for `refunds`). */
export type DeliveryIdPage = SourcePage<string>;

/**
 * What the delivery cost facts are read from (delivery cost report, PR 1.3): ordering, shipping and
 * commission-payouts through their reporting facades, with the caller's system-actor context
 * unchanged. Never a table of theirs, and never a customer, an address or a postcode.
 */
export interface DeliveryCostSources {
  /**
   * The courier deliveries among at most {@link DELIVERY_BATCH} seller orders. One that is unknown,
   * unpaid, of another Market or a pickup is absent.
   */
  deliveries(
    context: CallContext,
    sellerOrderIds: readonly string[],
  ): Promise<Result<readonly DeliveryCostSource[], SourceUnavailable>>;
  /**
   * The seller orders that changed in the window on one owner's side: `orders` (paid, accepted,
   * ready, booked, shipped, delivered, cancelled), `couriers` (a booking, a fallback, a fleet fee, a
   * confirmed courier invoice)
   * or `refunds` (a refund succeeded). A page may name one seller order twice (`refunds`).
   */
  changed(
    context: CallContext,
    list: DeliveryChangeList,
    window: ClosedWindow,
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>>;
  /** Every seller order paid before `until`, for the backfill (others may be among them). */
  history(
    context: CallContext,
    until: SourceWindow['to'],
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>>;
}

export const DELIVERY_COST_SOURCES = Symbol('reporting.DeliveryCostSources');
