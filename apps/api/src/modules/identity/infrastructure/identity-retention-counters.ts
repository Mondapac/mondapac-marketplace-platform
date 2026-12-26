import type { FactoryProvider } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { newlyDeleted, RetentionCounters } from '../../../platform/retention/retention-periods';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const cutoffOf = ({ days }: { readonly days: number }, at: Temporal.Instant) =>
  at.subtract({ hours: 24 * days });

/**
 * What a shorter period deletes of the sign-in records and of the accounts nobody verified (ADR-0076),
 * by the same cutoffs as the clean-ups. An email mark carries its own end, so there is nothing to count.
 */
export const identityRetentionCountersProvider: FactoryProvider = {
  provide: Symbol('identity:retention-counters'),
  inject: [PrismaService, UNIT_OF_WORK, RetentionCounters],
  useFactory: (
    prisma: PrismaService,
    unitOfWork: UnitOfWork,
    counters: RetentionCounters,
  ): true => {
    counters.register('sign-in-records', async ({ market }, change, take) => {
      const { from, to } = newlyDeleted(change, cutoffOf);
      const occurredAt = { lt: toDate(to), ...(from === null ? {} : { gte: toDate(from) }) };
      const counted = await unitOfWork.run<number, never>(
        market,
        async () =>
          ok(
            await prisma
              .tx(market)
              .identitySignInRecord.count({
                where: { marketId: market.marketId, occurredAt },
                take,
              }),
          ),
        { readOnly: true },
      );
      return counted.ok ? counted.value : null;
    });
    counters.register('unverified-accounts', async ({ market }, change, take) => {
      const { from, to } = newlyDeleted(change, cutoffOf);
      const signedUpAt = { lt: toDate(to), ...(from === null ? {} : { gte: toDate(from) }) };
      const where = { marketId: market.marketId, emailVerifiedAt: null, signedUpAt };
      const counted = await unitOfWork.run<number, never>(
        market,
        async () => ok(await prisma.tx(market).identityAccount.count({ where, take })),
        { readOnly: true },
      );
      return counted.ok ? counted.value : null;
    });
    return true;
  },
};
