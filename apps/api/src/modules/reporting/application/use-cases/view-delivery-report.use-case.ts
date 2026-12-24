import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_DELIVERY_REPORT_VIEW } from '../../contracts/permissions';
import {
  BIGGEST_LOSSES,
  breakdownRows,
  courierOf,
  dailyTallies,
  freeDeliveryRows,
  inResult,
  lossReasons,
  resultBridge,
  storeBreakdown,
  tallyBy,
  tallyOf,
  unplacedGroup,
  type BreakdownRow,
  type BridgeRow,
  type DeliveryFigures,
  type DeliveryLoss,
  type DeliveryTally,
  type FreeDeliveryRow,
  type LossReason,
} from '../../domain/delivery-report';
import type { MarketDay } from '../../domain/facts';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import {
  historyOf,
  nameIn,
  readDeliveryPeriod,
  summaryOf,
  type DeliveryPeriod,
  type DeliveryReportDependencies,
  type DeliverySummary,
} from '../delivery-report-flow';
import type { DeliveryReportLabels } from '../ports/delivery-report-labels';

export interface ViewDeliveryReportDependencies extends DeliveryReportDependencies {
  readonly labels: DeliveryReportLabels;
}

export interface NamedStoreRow {
  readonly sellerId: Id<'Seller'>;
  /** Null when no name is known or it could not be read. */
  readonly storeName: string | null;
  readonly figures: DeliveryFigures;
}

export interface NamedLoss {
  readonly loss: DeliveryLoss;
  readonly storeName: string | null;
  /** Null when the viewer may not see orders, or it could not be read. */
  readonly reference: string | null;
  /** The largest first. */
  readonly reasons: readonly LossReason[];
}

export interface DeliveryReportAnswer extends DeliveryPeriod {
  readonly summary: DeliverySummary;
  readonly days: readonly { readonly day: MarketDay; readonly tally: DeliveryTally }[];
  readonly bridge: readonly { readonly row: BridgeRow; readonly amount: bigint }[];
  readonly byCourier: readonly BreakdownRow<string | null>[];
  readonly byState: readonly BreakdownRow<string | null>[];
  readonly byMethod: readonly BreakdownRow<string | null>[];
  readonly topStores: readonly NamedStoreRow[];
  readonly otherStores: { readonly stores: number; readonly figures: DeliveryFigures } | null;
  readonly freeDelivery: readonly FreeDeliveryRow[];
  readonly biggestLosses: readonly NamedLoss[];
}

/**
 * `reporting.view-delivery-report` (delivery cost report, PR 1.4): what courier deliveries brought
 * in and cost over a preset or a custom range of Market days (at most 13 months, by the day each
 * order was paid): the totals against the period before, each day, how the result comes about, the
 * breakdowns, the free delivery by reason and the ten biggest losses. Key
 * `reporting.delivery-report.view` (protected: the platform's delivery profit and loss, which the
 * Viewer role must not see), a platform admin acting as themselves. The figures are reporting's own;
 * the store names and order references come from their owners after the reads and may be missing.
 */
export class ViewDeliveryReport extends UseCase<KpiInput, DeliveryReportAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-delivery-report',
    rule: { kind: 'permissions', allOf: [REPORTING_DELIVERY_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewDeliveryReportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<DeliveryReportAnswer, KpiFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { reader, labels } = this.deps;
    const { market } = context;
    const read = await readDeliveryPeriod(
      this.deps,
      context,
      input,
      async (current, previous, zone) => {
        const [paid, unplaced, before, routes, stores, free, cancelled, losses, backfill] =
          await Promise.all([
            reader.byDay(market, current),
            reader.unplacedCharges(market, current),
            reader.totals(market, previous),
            reader.byRoute(market, current),
            reader.byStore(market, current),
            reader.freeDelivery(market, current),
            reader.cancelledQuotes(market, current),
            reader.biggestLosses(market, current, BIGGEST_LOSSES),
            reader.backfill(market),
          ]);
        const days = [
          ...paid,
          ...unplaced.map(({ issuedOn, billed }) => unplacedGroup(issuedOn, billed)),
        ];
        const tally = tallyOf(days);
        const freeDelivery = freeDeliveryRows(free);
        const routeRows = <K extends string | null>(keyOf: (key: (typeof routes)[0]['key']) => K) =>
          inResult(breakdownRows(tallyBy(routes, keyOf)));
        return {
          summary: summaryOf(
            tally,
            tallyOf(before).figures,
            freeDelivery,
            historyOf(backfill, zone),
          ),
          days: dailyTallies(current.range, days),
          bridge: resultBridge(tally.figures, cancelled),
          byCourier: routeRows(courierOf),
          byState: routeRows((route) => route.deliveryState),
          byMethod: routeRows((route) => route.deliveryMethod),
          stores: storeBreakdown(breakdownRows(tallyBy(stores, (seller) => seller))),
          freeDelivery,
          losses,
        };
      },
    );
    if (!read.ok) return read;
    const { answer, ...period } = read.value;
    const { stores, losses, ...report } = answer;
    const [storeNames, references] = await Promise.all([
      labels.storeNames(context, [
        ...new Set([...stores.top.map((row) => row.key), ...losses.map((loss) => loss.sellerId)]),
      ]),
      labels.orderReferences(
        context,
        losses.map((loss) => loss.sellerOrderId),
      ),
    ]);
    return ok({
      ...period,
      ...report,
      topStores: stores.top.map((row) => ({
        sellerId: row.key,
        storeName: nameIn(storeNames, row.key),
        figures: row.tally.figures,
      })),
      otherStores: stores.others,
      biggestLosses: losses.map((loss) => ({
        loss,
        storeName: nameIn(storeNames, loss.sellerId),
        reference: nameIn(references, loss.sellerOrderId),
        reasons: lossReasons(loss),
      })),
    });
  }
}
