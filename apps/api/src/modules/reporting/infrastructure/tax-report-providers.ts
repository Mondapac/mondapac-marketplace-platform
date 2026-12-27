import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  BACKFILL_PROGRESS_STORE,
  type BackfillProgressStore,
} from '../application/ports/backfill-progress-store';
import {
  DELIVERY_REPORT_LABELS,
  type DeliveryReportLabels,
} from '../application/ports/delivery-report-labels';
import { MARKET_ZONE, type MarketZone } from '../application/ports/market-zone';
import { OWN_TAX_READER, type OwnTaxReader } from '../application/ports/own-tax-reader';
import { OWN_TAX_SOURCES, type OwnTaxSources } from '../application/ports/own-tax-sources';
import { SELLER_TAX_READER, type SellerTaxReader } from '../application/ports/seller-tax-reader';
import type { TaxReportDependencies } from '../application/tax-report-flow';
import { ExportOwnTax } from '../application/use-cases/export-own-tax.use-case';
import { ExportSellerTax } from '../application/use-cases/export-seller-tax.use-case';
import { ListSellerTax } from '../application/use-cases/list-seller-tax.use-case';
import { ViewMarketplaceOwnTax } from '../application/use-cases/view-marketplace-own-tax.use-case';
import { ViewTaxReport } from '../application/use-cases/view-tax-report.use-case';

const TAX_REPORT_DEPENDENCIES = Symbol('reporting.TaxReportDependencies');

/** Analytics > Tax and its highlight (tax section PR 2.3). */
export const taxReportProviders: readonly FactoryProvider[] = [
  {
    provide: TAX_REPORT_DEPENDENCIES,
    inject: [
      UNIT_OF_WORK,
      OWN_TAX_READER,
      SELLER_TAX_READER,
      BACKFILL_PROGRESS_STORE,
      OWN_TAX_SOURCES,
      MARKET_ZONE,
      CLOCK,
    ],
    useFactory: (
      unitOfWork: UnitOfWork,
      ownTax: OwnTaxReader,
      sellerTax: SellerTaxReader,
      progress: BackfillProgressStore,
      sources: OwnTaxSources,
      zone: MarketZone,
      clock: Clock,
    ): TaxReportDependencies => ({
      unitOfWork,
      ownTax,
      sellerTax,
      progress,
      sources,
      zone,
      clock,
    }),
  },
  ...[ViewTaxReport, ViewMarketplaceOwnTax].map((type) => ({
    provide: type,
    inject: [USE_CASE_GATE, TAX_REPORT_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: TaxReportDependencies) => new type(gate, deps),
  })),
  {
    provide: ListSellerTax,
    inject: [USE_CASE_GATE, TAX_REPORT_DEPENDENCIES, DELIVERY_REPORT_LABELS],
    useFactory: (gate: UseCaseGate, deps: TaxReportDependencies, labels: DeliveryReportLabels) =>
      new ListSellerTax(gate, { ...deps, labels }),
  },
  {
    provide: ExportOwnTax,
    inject: [USE_CASE_GATE, TAX_REPORT_DEPENDENCIES, AUDIT_WRITER, SHEET_WRITER],
    useFactory: (
      gate: UseCaseGate,
      deps: TaxReportDependencies,
      audit: AuditWriter,
      sheetWriter: SheetWriter,
    ) => new ExportOwnTax(gate, { ...deps, audit, sheetWriter }),
  },
  {
    provide: ExportSellerTax,
    inject: [
      USE_CASE_GATE,
      TAX_REPORT_DEPENDENCIES,
      DELIVERY_REPORT_LABELS,
      AUDIT_WRITER,
      SHEET_WRITER,
    ],
    useFactory: (
      gate: UseCaseGate,
      deps: TaxReportDependencies,
      labels: DeliveryReportLabels,
      audit: AuditWriter,
      sheetWriter: SheetWriter,
    ) => new ExportSellerTax(gate, { ...deps, labels, audit, sheetWriter }),
  },
];
