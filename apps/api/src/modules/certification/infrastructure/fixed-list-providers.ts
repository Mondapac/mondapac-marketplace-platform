import type { FactoryProvider } from '@nestjs/common';
import type { FixedListCoverageSource } from '../../../platform/languages/fixed-list-coverage';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { CERTIFICATION_FIXED_LISTS } from '../contracts/certification-fixed-lists';
import { PrismaCertificationFixedLists } from './prisma-certification-fixed-lists';

/** Certificate type counts for the languages publish gate (language module build phase 10). */
export const fixedListProviders: FactoryProvider[] = [
  {
    provide: CERTIFICATION_FIXED_LISTS,
    inject: [PrismaService, UNIT_OF_WORK],
    useFactory: (prisma: PrismaService, unitOfWork: UnitOfWork): FixedListCoverageSource =>
      new PrismaCertificationFixedLists(prisma, unitOfWork),
  },
];
