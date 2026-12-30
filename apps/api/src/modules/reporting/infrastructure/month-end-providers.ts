import type { FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import {
  ExceljsWorkbookWriter,
  WORKBOOK_WRITER,
  type WorkbookWriter,
} from '../../../platform/list-export';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  RETENTION_PERIODS,
  type RetentionPeriods,
} from '../../../platform/retention/retention-periods';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  COMMISSION_PAYOUTS_MONTH_END_FACADE,
  type CommissionPayoutsMonthEndFacade,
} from '../../commission-payouts';
import { WALLET_MONTH_END_FACADE, type WalletMonthEndFacade } from '../../wallet';
import type { MonthEndDependencies } from '../application/month-end-build';
import {
  BACKFILL_PROGRESS_STORE,
  type BackfillProgressStore,
} from '../application/ports/backfill-progress-store';
import {
  DELIVERY_REPORT_LABELS,
  type DeliveryReportLabels,
} from '../application/ports/delivery-report-labels';
import { MARKET_ZONE, type MarketZone } from '../application/ports/market-zone';
import { MONTH_END_READER, type MonthEndReader } from '../application/ports/month-end-reader';
import { MONTH_END_SOURCES, type MonthEndSources } from '../application/ports/month-end-sources';
import { MONTH_END_STORE, type MonthEndStore } from '../application/ports/month-end-store';
import { BuildMonthEnds } from '../application/use-cases/build-month-ends.use-case';
import { CreateMonthEnd } from '../application/use-cases/create-month-end.use-case';
import { DownloadMonthEnd } from '../application/use-cases/download-month-end.use-case';
import { PurgeMonthEnds } from '../application/use-cases/purge-month-ends.use-case';
import { ListMonthEnds } from '../application/use-cases/list-month-ends.use-case';
import { ViewMonthEnd } from '../application/use-cases/view-month-end.use-case';
import { FacadeMonthEndSources } from './facade-month-end-sources';
import { monthEndRetentionCounterProvider } from './month-end-retention-counter';
import { PrismaMonthEndReader } from './prisma-month-end.reader';
import { PrismaMonthEndStore } from './prisma-month-end.store';

const MONTH_END_DEPENDENCIES = Symbol('reporting.MonthEndDependencies');

/** Accounting > Month end (accounting 3.2). */
export const monthEndProviders: readonly FactoryProvider[] = [
  monthEndRetentionCounterProvider,
  { provide: WORKBOOK_WRITER, useFactory: (): WorkbookWriter => new ExceljsWorkbookWriter() },
  {
    provide: MONTH_END_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MonthEndReader => new PrismaMonthEndReader(prisma),
  },
  {
    provide: MONTH_END_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MonthEndStore => new PrismaMonthEndStore(prisma),
  },
  {
    provide: MONTH_END_SOURCES,
    inject: [COMMISSION_PAYOUTS_MONTH_END_FACADE, WALLET_MONTH_END_FACADE, DELIVERY_REPORT_LABELS],
    useFactory: (
      payouts: CommissionPayoutsMonthEndFacade,
      wallet: WalletMonthEndFacade,
      labels: DeliveryReportLabels,
    ): MonthEndSources => new FacadeMonthEndSources(payouts, wallet, labels),
  },
  {
    provide: MONTH_END_DEPENDENCIES,
    inject: [
      UNIT_OF_WORK,
      MONTH_END_STORE,
      MONTH_END_READER,
      MONTH_END_SOURCES,
      BACKFILL_PROGRESS_STORE,
      MARKET_ZONE,
      OBJECT_STORE,
      WORKBOOK_WRITER,
      CLOCK,
      ID_GENERATOR,
    ],
    useFactory: (
      unitOfWork: UnitOfWork,
      store: MonthEndStore,
      reader: MonthEndReader,
      sources: MonthEndSources,
      progress: BackfillProgressStore,
      zone: MarketZone,
      objectStore: ObjectStore,
      workbook: WorkbookWriter,
      clock: Clock,
      ids: IdGenerator,
    ): MonthEndDependencies => ({
      ...{ unitOfWork, store, reader, sources, progress },
      ...{ zone, objectStore, workbook, clock, ids },
    }),
  },
  ...[ListMonthEnds, ViewMonthEnd, BuildMonthEnds].map((type) => ({
    provide: type,
    inject: [USE_CASE_GATE, MONTH_END_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: MonthEndDependencies) => new type(gate, deps),
  })),
  ...[CreateMonthEnd, DownloadMonthEnd].map((type) => ({
    provide: type,
    inject: [USE_CASE_GATE, MONTH_END_DEPENDENCIES, AUDIT_WRITER],
    useFactory: (gate: UseCaseGate, deps: MonthEndDependencies, audit: AuditWriter) =>
      new type(gate, { ...deps, audit }),
  })),
  {
    provide: PurgeMonthEnds,
    inject: [USE_CASE_GATE, MONTH_END_DEPENDENCIES, RETENTION_PERIODS],
    useFactory: (gate: UseCaseGate, deps: MonthEndDependencies, retention: RetentionPeriods) =>
      new PurgeMonthEnds(gate, { ...deps, retention }),
  },
];
