import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { PayoutAccountPolicy } from '../ports/payout-account-cases';
import type { ApprovedSellingFacts } from '../ports/selling-facts.repository';

/**
 * Of these sellers, those whose new sales are stopped because they have no payout account (lawyer's
 * answer 8). The rule is read live, outside any unit, and only when a seller is past its day: a rule
 * that became milder opens everybody at once. Throws when it cannot be read.
 */
export async function stoppedByPayoutAccount(
  policy: PayoutAccountPolicy,
  context: CallContext,
  facts: ReadonlyMap<Id<'Seller'>, Pick<ApprovedSellingFacts, 'payoutAccountDueAt'>>,
  now: Temporal.Instant,
): Promise<ReadonlySet<Id<'Seller'>>> {
  const pastDue = [...facts].filter(
    ([, { payoutAccountDueAt }]) =>
      payoutAccountDueAt !== null && now.epochMilliseconds >= payoutAccountDueAt.epochMilliseconds,
  );
  if (pastDue.length === 0) return new Set();
  const { whenMissing } = await policy.rule(context);
  return new Set(whenMissing === 'stop-sales' ? pastDue.map(([sellerId]) => sellerId) : []);
}
