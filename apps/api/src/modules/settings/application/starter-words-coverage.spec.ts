import { readFileSync } from 'node:fs';
import path from 'node:path';
import { foldForBlockedTerms } from '@mondapac/shared-kernel';

// The seed copies the Market file's `contentFilter.blockedTerms` only. A word that only the old
// `reviews.autoChecks.blockedTerms` held would be lost after the seed, so every such word must also
// be in the content filter's list (phase 2 review, kept for the phase 3 PR).
const MARKETS = ['AU'] as const;

describe('Market starter blocked words', () => {
  it.each(MARKETS)('%s: the reviews-only list is a subset of the seeded list', (market) => {
    const file = JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../../../../../../config/markets/${market}.json`),
        'utf8',
      ),
    ) as {
      contentFilter?: { blockedTerms?: readonly string[] };
      reviews?: { autoChecks?: { blockedTerms?: readonly string[] } };
    };
    const seeded = new Set((file.contentFilter?.blockedTerms ?? []).map(foldForBlockedTerms));
    const reviewsOnly = (file.reviews?.autoChecks?.blockedTerms ?? []).filter(
      (term) => !seeded.has(foldForBlockedTerms(term)),
    );
    expect(reviewsOnly).toEqual([]);
  });
});
