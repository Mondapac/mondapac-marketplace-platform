import type { FactoryProvider } from '@nestjs/common';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { CREDIT_MONTH_READER, type CreditMonthReader } from '../application/ports/month-end.reader';
import { CreditMonthQuery } from '../application/use-cases/credit-month.use-case';
import {
  WALLET_MONTH_END_FACADE,
  type WalletMonthEndFacade,
} from '../contracts/month-end.contract';
import { PrismaCreditMonthReader } from './prisma-credit-month.reader';

/** What reporting's month end package reads of this module (accounting 3.2). */
export const monthEndProviders: readonly FactoryProvider[] = [
  {
    provide: CREDIT_MONTH_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CreditMonthReader => new PrismaCreditMonthReader(prisma),
  },
  {
    provide: CreditMonthQuery,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, CREDIT_MONTH_READER],
    useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: CreditMonthReader) =>
      new CreditMonthQuery(gate, { unitOfWork, reader }),
  },
  {
    provide: WALLET_MONTH_END_FACADE,
    inject: [CreditMonthQuery],
    useFactory: (month: CreditMonthQuery): WalletMonthEndFacade => ({
      creditMonth: (context, window) => month.execute(context, window),
    }),
  },
];
