import type { FactoryProvider } from '@nestjs/common';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  SELLER_OWNER_SECURITY_READER,
  type SellerOwnerSecurity,
  type SellerOwnerSecurityReader,
} from '../../application/ports/seller-owner-security.reader';

/**
 * {@link SellerOwnerSecurityReader} on `identity`'s own tables, in three flat statements that each name
 * the Market: the owner memberships by seller, then their accounts and factors by account. The accounts
 * are not filtered, so an owner that is disabled or unverified is answered as such and never left out.
 */
export class PrismaSellerOwnerSecurityReader implements SellerOwnerSecurityReader {
  constructor(private readonly prisma: PrismaService) {}

  async ownersOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly SellerOwnerSecurity[]> {
    if (sellerIds.length === 0) return [];
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const owners = await tx.identitySellerMembership.findMany({
      where: {
        marketId,
        sellerId: { in: [...sellerIds] },
        state: 'active',
        account: {
          marketId,
          roleAssignments: {
            some: { marketId, role: { marketId, scope: 'seller', kind: 'system' } },
          },
        },
      },
      select: { sellerId: true, accountId: true },
    });
    if (owners.length === 0) return [];
    const accountIds = [...new Set(owners.map((owner) => owner.accountId))];
    const accounts = await tx.identityAccount.findMany({
      where: { marketId, id: { in: accountIds } },
      select: { id: true, population: true, status: true, emailVerifiedAt: true },
    });
    const factors = await tx.identitySecondFactor.findMany({
      where: { marketId, accountId: { in: accountIds }, state: 'active' },
      select: { accountId: true },
    });
    const usable = new Set(
      accounts
        .filter(
          ({ population, status, emailVerifiedAt }) =>
            population === 'seller' && status === 'active' && emailVerifiedAt !== null,
        )
        .map(({ id }) => id),
    );
    const secured = new Set(factors.map(({ accountId }) => accountId));
    return owners.map(({ sellerId, accountId }) => ({
      sellerId: sellerId as Id<'Seller'>,
      usable: usable.has(accountId),
      secondFactorActive: secured.has(accountId),
    }));
  }
}

/** Binds {@link SELLER_OWNER_SECURITY_READER} (only `infrastructure/` may reach `PrismaService`). */
export const sellerOwnerSecurityReaderProvider: FactoryProvider<SellerOwnerSecurityReader> = {
  provide: SELLER_OWNER_SECURITY_READER,
  inject: [PrismaService],
  useFactory: (prisma: PrismaService) => new PrismaSellerOwnerSecurityReader(prisma),
};
