import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { ReviewerNames } from '../application/ports/reviewer-names';

/**
 * Reviewer short names ("Maryam R.") from identity's public-safe `reviewerShortNames`. The caller
 * asks only for authors of published, non-anonymous reviews. A refusal is thrown so the read flow
 * falls back to "Verified buyer" (it never shows a wrong name).
 */
export class IdentityReviewerNames implements ReviewerNames {
  constructor(private readonly identity: IdentityFacade) {}

  async shortNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, string>> {
    const answer = await this.identity.reviewerShortNames(context, accountIds);
    if (!answer.ok) throw new Error(`reviews.reviewer-names: ${answer.error.code}`);
    return new Map(answer.value.map((row) => [row.accountId, row.shortName]));
  }
}
