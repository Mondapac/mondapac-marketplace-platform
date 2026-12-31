import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  countSellerWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import { sellerDisputeDeadline } from '../../domain/seller-dispute';
import type { CommissionPayoutsWorkQueueCountReader } from '../ports/work-queue-count.reader';
import {
  firstLeadDays,
  sellerDeadlineZone,
  type SellerDeadlineDependencies,
} from '../seller-deadline-rule';

/**
 * `commission-payouts.count-seller-disputes-needing-reply` (dashboards upgrade, phase 1, seller tasks): the disputes on the seller's own orders that need a response (the `needs-response` bucket).
 * Overdue: the seller's own deadline has passed; the oldest is the nearest of those. The bank's
 * date never leaves this module: the seller's deadline is earlier (`domain/seller-dispute.ts`).
 * Rule: the key `commission-payouts.earnings.view` (the module's one seller read key: the money
 * the seller is owed), the session's own seller only, allowed while the seller is not approved (a
 * suspended seller still sees what holds its money, as its dispute and hold lists). One read-only
 * unit.
 */
export class CountSellerDisputesNeedingReply extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.count-seller-disputes-needing-reply',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WorkQueueCountDependencies<CommissionPayoutsWorkQueueCountReader> &
      SellerDeadlineDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countSellerWorkQueue(
      this.deps,
      context,
      query,
      async (counts, sellerId, zone: string) => {
        const found = await counts.sellerDisputesNeedingReply(context.market, sellerId);
        const first = found.some(({ leadDays }) => leadDays === null)
          ? await firstLeadDays(this.deps, context)
          : null;
        let count = 0;
        let overdue = 0;
        let oldestAt: Temporal.Instant | null = null;
        for (const dates of found) {
          count += dates.count;
          const leadDays = dates.leadDays ?? first;
          // Without lead days there is no deadline to tell: the bank's own must not stand in for it.
          if (dates.evidenceDueBy === null || leadDays === null) continue;
          const deadline = sellerDisputeDeadline(dates.evidenceDueBy, { leadDays, zone });
          if (Temporal.Instant.compare(deadline, query.now) < 0) overdue += dates.count;
          if (oldestAt === null || Temporal.Instant.compare(deadline, oldestAt) < 0) {
            oldestAt = deadline;
          }
        }
        return { count, overdue, oldestAt };
      },
      (sellerId) => sellerDeadlineZone(this.deps, context, sellerId),
    );
  }
}
