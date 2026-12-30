import type { FactoryProvider } from '@nestjs/common';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { MONTH_END_READER, type MonthEndReader } from '../application/ports/month-end.reader';
import { MonthEndBooksQuery } from '../application/use-cases/month-end-books.use-case';
import { MonthEndChecksQuery } from '../application/use-cases/month-end-checks.use-case';
import {
  COMMISSION_PAYOUTS_MONTH_END_FACADE,
  type CommissionPayoutsMonthEndFacade,
} from '../contracts/month-end.contract';
import { PrismaMonthEndReader } from './prisma-month-end.reader';

/** What reporting's month end package reads of this module (accounting 3.2). */
export const monthEndProviders: readonly FactoryProvider[] = [
  {
    provide: MONTH_END_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MonthEndReader => new PrismaMonthEndReader(prisma),
  },
  ...[MonthEndBooksQuery, MonthEndChecksQuery].map((type) => ({
    provide: type,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, MONTH_END_READER],
    useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: MonthEndReader) =>
      new type(gate, { unitOfWork, reader }),
  })),
  {
    provide: COMMISSION_PAYOUTS_MONTH_END_FACADE,
    inject: [MonthEndBooksQuery, MonthEndChecksQuery],
    useFactory: (
      books: MonthEndBooksQuery,
      checks: MonthEndChecksQuery,
    ): CommissionPayoutsMonthEndFacade => ({
      sellerBooks: (context, window) => books.execute(context, window),
      checks: (context, days) => checks.execute(context, days),
    }),
  },
];
