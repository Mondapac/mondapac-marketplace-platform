import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CreditRecord } from '../domain/credit';
import { CreditChanged, reportedKindOf, type CreditChange } from '../domain/events';
import type { PromotionsDependencies } from './promotions-dependencies';

export interface ChangedCredit {
  readonly credit: Pick<CreditRecord, 'id' | 'orderId' | 'kind'>;
  readonly change: CreditChange;
}

/**
 * Publishes {@link CreditChanged} for each change, in the caller's open unit, after its rows were
 * written. Call it only for rows that really changed: a replay that wrote nothing publishes
 * nothing. `causedBy` is the event whose delivery made the change, if any.
 */
export async function publishCreditChanges(
  deps: PromotionsDependencies,
  context: CallContext,
  changes: readonly ChangedCredit[],
  causedBy?: Id<'event'>,
): Promise<void> {
  if (changes.length === 0) return;
  const occurredAt = deps.clock.now();
  await deps.outbox.append(
    context,
    changes.map(({ credit, change }) => {
      const changeId = deps.ids.next<'PromotionCreditChange'>();
      return CreditChanged.record({
        aggregateId: changeId,
        aggregateVersion: 1,
        occurredAt,
        payload: {
          changeId,
          creditId: credit.id,
          // A referral reward belongs to no order (R9), although its row names the qualifying one.
          orderId: credit.kind === 'CASHBACK' ? credit.orderId : null,
          kind: reportedKindOf(credit.kind),
          change,
        },
      });
    }),
    causedBy,
  );
}
