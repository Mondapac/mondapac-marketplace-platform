import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_REPORT_DELIVERIES,
  type DeliveryReportCosts,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import {
  chargedDeliveryOf,
  courierFeesOf,
  invoicedDeliveryOf,
} from '../../domain/courier-invoice-cost';
import type { CourierInvoiceReportReader } from '../ports/courier-invoice-report.reader';
import { reportIdsOf } from '../report-ids';
import type { ShippingDependencies } from '../shipping-dependencies';

export interface DeliveryReportCostsDependencies extends Pick<
  ShippingDependencies,
  'unitOfWork' | 'bookings' | 'ledger'
> {
  readonly invoiceReports: CourierInvoiceReportReader;
}

interface Input {
  readonly sellerOrderIds: unknown;
}

type Answer = ReadonlyMap<Id<'SellerOrder'>, DeliveryReportCosts>;

/**
 * `shipping.delivery-report-costs`: the live courier booking, the fallback booking's price, the
 * fleet fees, what confirmed courier invoices billed and what the fleet says it charged, of some seller orders, for reporting's
 * delivery cost report. Rule `system`. Fleets, progress and money only; the request is checked whole
 * before any read.
 */
export class DeliveryReportCostsQuery extends UseCase<Input, Answer, ShippingReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.delivery-report-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryReportCostsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<Answer, ShippingReportingFailure>> {
    const ids = reportIdsOf<'SellerOrder'>(input?.sellerOrderIds, MAX_REPORT_DELIVERIES);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok(new Map());
    const { market } = context;
    const read = await this.deps.unitOfWork.run<Answer, ShippingReportingFailure>(
      market,
      async () => {
        const [bookings, { fallbacks, feesByReason }, charges, fleetCharges] = await Promise.all([
          this.deps.bookings.progressOfSellerOrders(market, ids),
          this.deps.ledger.costsOf(market, ids),
          this.deps.invoiceReports.chargesOf(market, ids),
          this.deps.ledger.chargesOf(market, ids),
        ]);
        const bookingOf = new Map(bookings.map((row) => [row.sellerOrderId, row] as const));
        const costs = new Map<Id<'SellerOrder'>, DeliveryReportCosts>();
        for (const id of ids) {
          const booking = bookingOf.get(id);
          const fallback = fallbacks.get(id);
          const billed = charges.get(id) ?? [];
          const told = fleetCharges.get(id) ?? [];
          const feesPaid = courierFeesOf(feesByReason.get(id) ?? [], billed, told);
          const invoiced = invoicedDeliveryOf(billed);
          const charged = chargedDeliveryOf(told, billed);
          if (!booking && !fallback && !charged && feesPaid === null && invoiced === null) continue;
          costs.set(id, {
            booking:
              booking === undefined ? null : { fleet: booking.fleet, progress: booking.progress },
            // The booked price itself, not the stored difference: that is never below zero, so a
            // cheaper replacement would be lost.
            fallback:
              fallback === undefined
                ? null
                : { fleet: fallback.bookedFleet, price: fallback.bookedPrice },
            fees: feesPaid,
            invoiced,
            charged,
          });
        }
        return ok(costs);
      },
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
