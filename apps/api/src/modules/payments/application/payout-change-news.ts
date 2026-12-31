import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { PayoutChangeRecorded } from '../domain/audit';
import { PayoutAccountChangedEvent } from '../domain/events';
import type { ChangeKind } from '../domain/payout-change';
import type { PaymentsDependencies } from './payments-dependencies';

/**
 * What follows every stored change of a payout account, in the unit that stored it: the audit line, and
 * the event behind the owner's mail (condition HP-2). The first bank account is no news.
 */
export async function announceChange(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: string,
  change: {
    readonly id: Id<'PayoutChange'>;
    readonly kind: ChangeKind;
    readonly detectedAt: Temporal.Instant;
    readonly coolingOffUntil: Temporal.Instant | null;
  },
): Promise<void> {
  const seller = sellerId as Id<'Seller'>;
  await deps.audit.record(
    context,
    PayoutChangeRecorded.entry(seller, {
      after: { changeId: change.id, kind: change.kind, coolingOffUntil: change.coolingOffUntil },
    }),
  );
  if (change.kind === 'initial') return;
  await deps.outbox.append(context, [
    PayoutAccountChangedEvent.record({
      aggregateId: change.id,
      aggregateVersion: 1,
      occurredAt: change.detectedAt,
      payload: { changeId: change.id, sellerId: seller },
    }),
  ]);
}
