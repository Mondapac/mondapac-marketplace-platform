import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { ApprovedSellingFacts } from '../ports/selling-facts.repository';
import type { TermsAcceptancePolicy } from '../ports/terms-requests';

/**
 * Of these sellers, those whose sales are stopped because they did not accept the Seller terms in
 * time (lawyer's answer 10). The rule is read live, outside any unit, and only when a seller is
 * overdue: a rule that became milder opens everybody at once. Throws when it cannot be read.
 */
export async function stoppedByTerms(
  policy: TermsAcceptancePolicy,
  context: CallContext,
  facts: ReadonlyMap<Id<'Seller'>, Pick<ApprovedSellingFacts, 'termsDueAt'>>,
  now: Temporal.Instant,
): Promise<ReadonlySet<Id<'Seller'>>> {
  const overdue = [...facts].filter(
    ([, { termsDueAt }]) =>
      termsDueAt !== null && now.epochMilliseconds >= termsDueAt.epochMilliseconds,
  );
  if (overdue.length === 0) return new Set();
  const { whenNew } = await policy.rule(context);
  return new Set(whenNew === 'stop-sales' ? overdue.map(([sellerId]) => sellerId) : []);
}
