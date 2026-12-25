import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { TypeLimits, TypeReviewCheck } from '../domain/type-limits';

// The limits of a type revision (data design 3.2, 3.3b), shared by the repositories that write a
// revision (admin registry, seed) and those that read one (admin registry, seller catalog).

/** The `include` of the activities, in a stable order. */
export const ELIGIBLE_ACTIVITIES_INCLUDE = { orderBy: { activityId: 'asc' } } as const;
/** The `include` of the review checks, in the order shown. */
export const REVIEW_CHECKS_INCLUDE = { orderBy: { position: 'asc' } } as const;

export interface LimitColumns {
  readonly maxValidityMonths: number | null;
  readonly minDaysLeft: number | null;
  readonly reminderDays: readonly number[];
  readonly eligibleActivities: readonly { activityId: string }[];
}

export const toApplicationLimits = (row: LimitColumns): Omit<TypeLimits, 'reviewChecks'> => ({
  eligibleActivityIds: row.eligibleActivities.map((a) => a.activityId as Id<'BusinessActivity'>),
  maxValidityMonths: row.maxValidityMonths,
  minDaysLeft: row.minDaysLeft,
  reminderDays: row.reminderDays,
});

export const toReviewChecks = (
  rows: readonly { readonly checkKey: string; readonly text: string }[],
): readonly TypeReviewCheck[] => rows.map((check) => ({ key: check.checkKey, text: check.text }));

export const toLimits = (
  row: LimitColumns & { readonly reviewChecks: readonly { checkKey: string; text: string }[] },
): TypeLimits => ({
  ...toApplicationLimits(row),
  reviewChecks: toReviewChecks(row.reviewChecks),
});

/** The limits held by the revision's own row; the reminders largest first, as the CHECK asks. */
export const limitColumns = (limits: TypeLimits) => ({
  maxValidityMonths: limits.maxValidityMonths,
  minDaysLeft: limits.minDaysLeft,
  reminderDays: [...limits.reminderDays].sort((a, b) => b - a),
});

/** Inserts the activities and checks of a revision, in the unit that inserted the revision. */
export async function insertLimitRows(
  prisma: PrismaService,
  market: MarketContext,
  typeRevisionId: string,
  limits: TypeLimits,
): Promise<void> {
  const tx = prisma.tx(market);
  const scope = { marketId: market.marketId, tenantId: market.tenantId, typeRevisionId };
  if (limits.eligibleActivityIds.length > 0) {
    await tx.certificationTypeEligibleActivity.createMany({
      data: limits.eligibleActivityIds.map((activityId) => ({ ...scope, activityId })),
    });
  }
  if (limits.reviewChecks.length > 0) {
    await tx.certificationTypeReviewCheck.createMany({
      data: limits.reviewChecks.map((check, i) => ({
        ...scope,
        checkKey: check.key,
        text: check.text,
        position: i + 1,
      })),
    });
  }
}
