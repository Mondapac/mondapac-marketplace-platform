import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import {
  REPORTING_DELIVERY_REPORT_VIEW,
  REPORTING_MARKETPLACE_REPORT_EXPORT,
} from '../../contracts/permissions';
import { DeliveryReportExported } from '../../domain/audit';
import type { DailyExportCell } from '../../domain/daily-export';
import {
  deliveryDayRows,
  deliveryExportHeader,
  deliveryRouteRows,
  deliveryStoreRows,
  isDeliveryBreakdown,
  withStoreNames,
  type DeliveryBreakdown,
} from '../../domain/delivery-report-export';
import { unplacedGroup } from '../../domain/delivery-report';
import type { DayRange } from '../../domain/period';
import {
  dailyExport,
  type DailyExportDependencies,
  type DailyExportFailure,
} from '../daily-export-flow';
import type { DeliveryReportLabels } from '../ports/delivery-report-labels';
import type { DeliveryReportReader } from '../ports/delivery-report-reader';

export interface ExportDeliveryReportDependencies extends DailyExportDependencies {
  readonly reader: DeliveryReportReader;
  readonly labels: DeliveryReportLabels;
  readonly audit: AuditWriter;
}

/**
 * `reporting.export-delivery-report` (delivery cost report, PR 1.4): the report's figures for a
 * preset or a custom range (at most 13 months, ending by the Market's today) as a CSV or XLSX file,
 * one row per `breakdown`: day (the default), courier, state, method or store. Every store is
 * listed, with its name. Keys `reporting.delivery-report.view` and
 * `reporting.marketplace-report.export`, a platform admin acting as themselves. Every export writes
 * an audit row (range, breakdown, format, row count; never a figure) in the unit that reads the
 * rows.
 */
export class ExportDeliveryReport extends UseCase<unknown, ExportFile, DailyExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-delivery-report',
    rule: {
      kind: 'permissions',
      allOf: [REPORTING_DELIVERY_REPORT_VIEW.key, REPORTING_MARKETPLACE_REPORT_EXPORT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ExportDeliveryReportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<ExportFile, DailyExportFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { breakdown = 'day', ...query } = (
      typeof input === 'object' && input !== null ? input : {}
    ) as Record<string, unknown>;
    if (!isDeliveryBreakdown(breakdown)) {
      return err({ code: 'validation.failed', fields: [{ path: 'breakdown', code: 'enum' }] });
    }
    const { audit, labels } = this.deps;
    return dailyExport(this.deps, context, query, {
      fallback: '30d',
      baseName: `delivery-costs-by-${breakdown}`,
      sheetName: 'Delivery costs',
      header: deliveryExportHeader(breakdown),
      rows: (range, currency) => this.rows(context, breakdown, range, currency),
      ...(breakdown === 'store'
        ? {
            named: async (rows: DailyExportCell[][]) =>
              withStoreNames(
                rows,
                await labels.storeNames(
                  context,
                  // The row of charges for no known delivery has no seller.
                  rows.flatMap(([sellerId]) => (sellerId === '' ? [] : [sellerId as Id<'Seller'>])),
                ),
              ),
          }
        : {}),
      audit: (after) =>
        audit.record(
          context,
          DeliveryReportExported.entry('delivery-costs', { after: { ...after, breakdown } }),
        ),
    });
  }

  private async rows(
    { market }: CallContext,
    breakdown: DeliveryBreakdown,
    range: DayRange,
    currency: string,
  ): Promise<DailyExportCell[][]> {
    const { reader } = this.deps;
    const scope = { currency, range };
    const unplaced = await reader.unplacedCharges(market, scope);
    if (breakdown === 'day') {
      return deliveryDayRows(range, currency, [
        ...(await reader.byDay(market, scope)),
        ...unplaced.map(({ issuedOn, billed }) => unplacedGroup(issuedOn, billed)),
      ]);
    }
    if (breakdown === 'store') {
      return deliveryStoreRows(currency, [
        ...(await reader.byStore(market, scope)),
        ...unplaced.map(({ billed }) => unplacedGroup(null, billed)),
      ]);
    }
    return deliveryRouteRows(breakdown, currency, [
      ...(await reader.byRoute(market, scope)),
      ...unplaced.map(({ fleet, billed }) =>
        unplacedGroup(
          { bookedFleet: fleet, quotedFleet: null, deliveryState: null, deliveryMethod: null },
          billed,
        ),
      ),
    ]);
  }
}
