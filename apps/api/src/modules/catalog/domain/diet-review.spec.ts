import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import {
  DietReview,
  dietReviewReasonsOf,
  fingerprintFactsOf,
  foodFactsFingerprintText,
  hasNoFoodFacts,
  HIGH_RISK_ALLERGENS,
  isDietSampled,
  permissiveFactsShown,
} from './diet-review';
import type { FoodFacts } from './food-facts';

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
const HASH = `sha256:${'a'.repeat(64)}`;
const NOT_DRAWN = 9_999;

const facts = (overrides: Partial<FoodFacts> = {}): FoodFacts => ({
  diet: [],
  contains: [],
  mayContain: [],
  statementComplete: false,
  basis: null,
  nutrition: {},
  ...overrides,
});

const openReview = (reasons = ['legal-claim'] as const) => {
  const opened = DietReview.open({
    id: 'r1' as Id<'DietReview'>,
    marketId: 'AU' as MarketId,
    productId: 'p1' as Id<'Product'>,
    ownerSellerId: null,
    revisionId: 'v1' as Id<'ProductRevision'>,
    factsHash: HASH,
    reasons,
    now: T0,
  });
  if (!opened.ok) throw new Error(opened.error.code);
  return opened.value;
};

describe('Diet review reasons (diet and allergen DA2)', () => {
  it('needs nothing for plain facts that the sample does not draw', () => {
    expect(
      dietReviewReasonsOf({
        facts: facts({ diet: ['vegetarian'] }),
        warnings: [],
        sampleBucket: NOT_DRAWN,
      }),
    ).toEqual([]);
  });

  it('sends a legal content claim to review', () => {
    expect(
      dietReviewReasonsOf({
        facts: facts({ diet: ['gluten-free'] }),
        warnings: [],
        sampleBucket: NOT_DRAWN,
      }),
    ).toEqual(['legal-claim']);
  });

  it('always sends a complete statement to review, even with every high-risk allergen declared', () => {
    expect(
      dietReviewReasonsOf({
        facts: facts({ statementComplete: true, contains: ['milk'] }),
        warnings: [],
        sampleBucket: NOT_DRAWN,
      }),
    ).toEqual(['high-risk-allergen']);
    expect(
      dietReviewReasonsOf({
        facts: facts({ statementComplete: true, contains: [...HIGH_RISK_ALLERGENS] }),
        warnings: [],
        sampleBucket: NOT_DRAWN,
      }),
    ).toEqual(['high-risk-allergen']);
  });

  it('sends a no-animal-ingredients claim to review as an animal-free claim', () => {
    expect(
      dietReviewReasonsOf({
        facts: facts({ diet: ['no-animal-ingredients'] }),
        warnings: [],
        sampleBucket: NOT_DRAWN,
      }),
    ).toEqual(['animal-free-claim']);
  });

  it('sends an energy that does not read to review, and samples only facts with no other reason', () => {
    expect(
      dietReviewReasonsOf({
        facts: facts(),
        warnings: [{ code: 'food-facts.energy-mismatch' }],
        sampleBucket: 0,
      }),
    ).toEqual(['energy-mismatch']);
    expect(dietReviewReasonsOf({ facts: facts(), warnings: [], sampleBucket: 0 })).toEqual([
      'sample',
    ]);
  });

  it('draws 5 in every 100 buckets, and a bucket out of range is drawn (fail closed)', () => {
    expect(isDietSampled(499)).toBe(true);
    expect(isDietSampled(500)).toBe(false);
    expect(isDietSampled(-1)).toBe(true);
    expect(isDietSampled(10_000)).toBe(true);
    expect(isDietSampled(1.5)).toBe(true);
  });
});

describe('food facts fingerprint', () => {
  it('ignores the order of codes and keeps every fact and the ingredients', () => {
    const one = fingerprintFactsOf({
      'food-contains': ['milk', 'egg'],
      'food-ingredients': 'Milk, egg',
      'food-energy': '1200',
    });
    const two = fingerprintFactsOf({
      'food-contains': ['egg', 'milk'],
      'food-ingredients': 'Milk, egg',
      'food-energy': '1200',
    });
    expect(foodFactsFingerprintText(one)).toBe(foodFactsFingerprintText(two));
    const changed = fingerprintFactsOf({
      'food-contains': ['egg', 'milk'],
      'food-ingredients': 'Milk, eggs',
      'food-energy': '1200',
    });
    expect(foodFactsFingerprintText(changed)).not.toBe(foodFactsFingerprintText(one));
  });

  it('tells a product without food facts', () => {
    expect(hasNoFoodFacts(fingerprintFactsOf({ brand: 'x' }))).toBe(true);
    expect(hasNoFoodFacts(fingerprintFactsOf({ 'food-ingredients': 'Salt' }))).toBe(false);
  });
});

describe('DietReview', () => {
  it('opens with its reasons once and gains a new reason while open', () => {
    const review = openReview();
    expect(review.addReason('legal-claim', T0)).toEqual({ ok: true, value: false });
    expect(review.addReason('buyer-report', T0)).toEqual({ ok: true, value: true });
    expect(review.state).toMatchObject({ reasons: ['legal-claim', 'buyer-report'], version: 2 });
  });

  it('refuses an empty or unknown reason list and a malformed fingerprint', () => {
    const base = {
      id: 'r' as Id<'DietReview'>,
      marketId: 'AU' as MarketId,
      productId: 'p' as Id<'Product'>,
      ownerSellerId: null,
      revisionId: 'v' as Id<'ProductRevision'>,
      now: T0,
    };
    expect(DietReview.open({ ...base, factsHash: HASH, reasons: [] }).ok).toBe(false);
    expect(DietReview.open({ ...base, factsHash: 'md5:x', reasons: ['sample'] }).ok).toBe(false);
  });

  it('is decided once: approve, reject with a code, or superseded by the system', () => {
    const approved = openReview();
    expect(approved.approve({ accountId: 'a' as Id<'Account'>, note: null, now: T0 }).ok).toBe(
      true,
    );
    expect(approved.state).toMatchObject({
      status: 'approved',
      decidedByAccountId: 'a',
      version: 2,
    });
    expect(
      approved.reject({ accountId: 'a' as Id<'Account'>, reason: 'other', note: null, now: T0 }),
    ).toEqual({
      ok: false,
      error: { code: 'diet-review.not-open' },
    });
    const rejected = openReview();
    expect(
      rejected.reject({
        accountId: 'a' as Id<'Account'>,
        reason: 'differs-from-label',
        note: 'x',
        now: T0,
      }).ok,
    ).toBe(true);
    expect(rejected.state).toMatchObject({
      status: 'rejected',
      rejectReason: 'differs-from-label',
    });
    const superseded = openReview();
    expect(superseded.supersede(T0).ok).toBe(true);
    expect(superseded.state).toMatchObject({ status: 'superseded', decidedByAccountId: null });
  });

  it('refuses a blank or too long note', () => {
    expect(openReview().approve({ accountId: 'a' as Id<'Account'>, note: '  ', now: T0 })).toEqual({
      ok: false,
      error: { code: 'diet-review.note-invalid' },
    });
    expect(
      openReview().approve({ accountId: 'a' as Id<'Account'>, note: 'x'.repeat(2001), now: T0 }).ok,
    ).toBe(false);
  });
});

describe('permissiveFactsShown', () => {
  it('hides while a row is open, shows facts that need no review, else only once approved', () => {
    expect(permissiveFactsShown({ needsReview: false, openRow: true, latestDecision: null })).toBe(
      false,
    );
    expect(permissiveFactsShown({ needsReview: false, openRow: false, latestDecision: null })).toBe(
      true,
    );
    expect(permissiveFactsShown({ needsReview: true, openRow: false, latestDecision: null })).toBe(
      false,
    );
    expect(
      permissiveFactsShown({ needsReview: true, openRow: false, latestDecision: 'rejected' }),
    ).toBe(false);
    expect(
      permissiveFactsShown({ needsReview: true, openRow: false, latestDecision: 'approved' }),
    ).toBe(true);
  });

  it('keeps facts hidden that an admin rejected, also when the rules alone ask no review', () => {
    // A buyer report opened the row (DA2 part 4): the rules found nothing, the admin found a mistake.
    expect(
      permissiveFactsShown({ needsReview: false, openRow: false, latestDecision: 'rejected' }),
    ).toBe(false);
    expect(
      permissiveFactsShown({ needsReview: false, openRow: false, latestDecision: 'approved' }),
    ).toBe(true);
  });
});
