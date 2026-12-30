import { HUMAN_REVIEW_KEYS, isHumanReviewKey, needsHumanReview } from './human-review';
import { MANIFEST } from './manifest.source-tree';

describe('isHumanReviewKey', () => {
  it('covers every key below a prefix, and only the key itself for a single one', () => {
    expect(isHumanReviewKey('legal.privacy.p1.title')).toBe(true);
    expect(isHumanReviewKey('legalities')).toBe(false);
    expect(isHumanReviewKey('seller.certificate')).toBe(true);
    expect(isHumanReviewKey('seller.certificates')).toBe(false);
  });

  it('names only keys that exist (legal pages are synced from their published page)', () => {
    const keys = MANIFEST.keys.map(({ key }) => key);
    const gone = HUMAN_REVIEW_KEYS.filter(
      (entry) =>
        entry !== 'legal.' &&
        !keys.some((key) => key === entry || (entry.endsWith('.') && key.startsWith(entry))),
    );
    expect(gone).toEqual([]);
  });

  it('has every certificate badge and declaration of the site; add a new one to the list', () => {
    const badges = MANIFEST.keys
      .filter(({ kind }) => kind !== 'admin')
      .map(({ key }) => key)
      .filter((key) => /^[a-z-]+\.(?:certificate|declared)-|\.certified$/u.test(key));
    expect(badges.length).toBeGreaterThan(10);
    expect(badges.filter((key) => !isHumanReviewKey(key))).toEqual([]);
  });

  it('has every text in which a user agrees to the terms', () => {
    const agrees = MANIFEST.keys.filter(
      ({ kind, english }) => kind !== 'admin' && /you agree to the <terms>/u.test(english),
    );
    expect(agrees.length).toBeGreaterThan(4);
    expect(agrees.filter(({ key }) => !isHumanReviewKey(key))).toEqual([]);
  });
});

describe('needsHumanReview', () => {
  const draft = { key: 'cart.title', english: 'Your cart', doubts: [] };

  it('is not asked for an ordinary text, also one with a small doubt', () => {
    expect(needsHumanReview(draft)).toBe(false);
    expect(needsHumanReview({ ...draft, doubts: ['length', 'not-compared'] })).toBe(false);
  });

  it('is asked for a listed key, consent and the review policy', () => {
    for (const key of ['checkout.agree-order', 'consent.title', 'cookies.lead', 'review-policy.a'])
      expect(needsHumanReview({ ...draft, key })).toBe(true);
  });

  it('is asked for the bare name of a certificate type, wherever it stands', () => {
    expect(needsHumanReview({ ...draft, english: ' Halal ' })).toBe(true);
  });

  it.each(['claim', 'new-claim', 'certificate-name', 'meaning'] as const)(
    'is asked for the doubt %s',
    (doubt) => expect(needsHumanReview({ ...draft, doubts: [doubt] })).toBe(true),
  );
});
