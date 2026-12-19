import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ServiceAreaSetLock } from '../application/ports/service-area-set-lock';

/** {@link ServiceAreaSetLock} on the named statement `sellers.lock-service-area-set`. */
export class PrismaServiceAreaSetLock implements ServiceAreaSetLock {
  constructor(private readonly prisma: PrismaService) {}

  async lock(market: MarketContext, mode: 'shared' | 'exclusive'): Promise<void> {
    await this.prisma.namedQuery(market, 'sellers.lock-service-area-set', { mode });
  }
}
