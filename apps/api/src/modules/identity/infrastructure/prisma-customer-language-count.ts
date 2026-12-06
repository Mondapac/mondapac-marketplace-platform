import type { FactoryProvider } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { BuyerLanguageCountSource } from '../../../platform/languages/buyer-language-count';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { IDENTITY_CUSTOMER_LANGUAGE_COUNT } from '../contracts/customer-language-count';

/**
 * Active customer accounts of the Market whose kept profile language is `language` (language
 * module build phase 10, Turn off impact). A count only, in one read-only unit of its own; a
 * failed read throws and the caller shows the impact as unknown.
 */
export class PrismaCustomerLanguageCount implements BuyerLanguageCountSource {
  constructor(
    private readonly prisma: PrismaService,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async count(market: MarketContext, language: string): Promise<number> {
    const read = await this.unitOfWork.run<number, never>(
      market,
      async () =>
        ok(
          await this.prisma.tx(market).identityAccount.count({
            where: {
              marketId: market.marketId,
              population: 'customer',
              status: 'active',
              locale: language,
            },
          }),
        ),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('identity.customer-language-count-failed');
    return read.value;
  }
}

/**
 * Binds {@link IDENTITY_CUSTOMER_LANGUAGE_COUNT} here, since only `infrastructure/` may reach
 * `PrismaService`; the module file imports this provider.
 */
export const customerLanguageCountProvider: FactoryProvider<BuyerLanguageCountSource> = {
  provide: IDENTITY_CUSTOMER_LANGUAGE_COUNT,
  inject: [PrismaService, UNIT_OF_WORK],
  useFactory: (prisma: PrismaService, unitOfWork: UnitOfWork) =>
    new PrismaCustomerLanguageCount(prisma, unitOfWork),
};
