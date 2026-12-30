import { evaluateGate, legalPageStatus, type GateInput } from './publish-gate';

// The six checks of the publish gate (design 5.2), pure.

const LISTS = ['categories', 'tags'];
const base = (over: Partial<GateInput> = {}): GateInput => ({
  siteText: { done: 2, total: 2 },
  buyerEmails: { done: 1, total: 1 },
  expectedLists: LISTS,
  fixedLists: [
    { list: 'categories', total: 2, translated: 2 },
    { list: 'tags', total: 0, translated: 0 },
  ],
  claimWordsCovered: true,
  claimsJudged: true,
  legalEnglish: { terms: 'e1', privacy: 'e2', cookies: 'e3', 'seller-terms': 'e4' },
  signedEnglish: { terms: 'e1', privacy: 'e2', cookies: 'e3', 'seller-terms': 'e4' },
  nativeReviewSigned: true,
  ...over,
});

describe('evaluateGate', () => {
  it('is ready only when every required check is done', () => {
    expect(evaluateGate(base())).toMatchObject({ ready: true, checksLeft: 0 });
  });

  it('is not done while one site text or one email is left', () => {
    const answer = evaluateGate(
      base({
        siteText: { done: 1, total: 2 },
        buyerEmails: { done: 0, total: 1 },
      }),
    );
    expect(answer.checks.slice(0, 2)).toEqual([
      { id: 'site-text', done: false, required: true, progress: { done: 1, total: 2 } },
      { id: 'buyer-emails', done: false, required: true, progress: { done: 0, total: 1 } },
    ]);
    expect(answer.checksLeft).toBe(2);
  });

  it('is not done with nothing to count', () => {
    expect(
      evaluateGate(base({ siteText: { done: 0, total: 0 }, buyerEmails: { done: 0, total: 0 } }))
        .checksLeft,
    ).toBe(2);
  });

  it('fails closed on a fixed list nobody counted', () => {
    const missing = evaluateGate(
      base({ fixedLists: [{ list: 'categories', total: 2, translated: 2 }] }),
    );
    expect(missing.checks[2]).toEqual({
      id: 'fixed-lists',
      done: false,
      required: true,
      progress: null,
    });
    expect(missing.fixedLists).toBeNull();
    expect(evaluateGate(base({ expectedLists: [] })).checks[2]?.done).toBe(false);
  });

  it.each([{ claimWordsCovered: false }, { claimsJudged: false }])(
    'needs the claim words covered, and every stored text judged with them (%j)',
    (missing) => {
      expect(evaluateGate(base(missing)).checks[3]).toEqual({
        id: 'claim-words',
        done: false,
        required: true,
        progress: null,
      });
    },
  );

  it('voids the legal sign-off when one page changed, and asks for English first', () => {
    const answer = evaluateGate(
      base({
        legalEnglish: { terms: 'e1-new', privacy: null, cookies: 'e3', 'seller-terms': 'e4' },
      }),
    );
    expect(answer.legalPages).toEqual([
      { page: 'terms', status: 'english-changed' },
      { page: 'privacy', status: 'english-missing' },
      { page: 'cookies', status: 'signed' },
      { page: 'seller-terms', status: 'signed' },
    ]);
    expect(answer.checks[4]).toEqual({
      id: 'legal-pages',
      done: false,
      required: true,
      progress: { done: 2, total: 4 },
    });
    expect(answer.ready).toBe(false);
    expect(answer.onlyLegalPagesLeft).toBe(true);
    // A page that could not be read is not a page that waits for its sign-off.
    const unread = evaluateGate(
      base({ signedEnglish: null, legalEnglish: { privacy: 'e2', cookies: 'e3' } }),
    );
    expect(unread.onlyLegalPagesLeft).toBe(false);
    const more = evaluateGate(base({ signedEnglish: null, claimsJudged: false }));
    expect(more.onlyLegalPagesLeft).toBe(false);
    expect(evaluateGate(base({ claimsJudged: false })).onlyLegalPagesLeft).toBe(false);
    expect(evaluateGate(base()).onlyLegalPagesLeft).toBe(false);
  });

  it('asks for a new sign-off when a legal page was not on the list that was signed', () => {
    const answer = evaluateGate(
      base({ signedEnglish: { terms: 'e1', privacy: 'e2', cookies: 'e3' } }),
    );
    expect(answer.legalPages[3]).toEqual({ page: 'seller-terms', status: 'not-signed' });
    expect(answer.checks[4]?.done).toBe(false);
    expect(evaluateGate(base({ signedEnglish: null })).checks[4]?.progress).toEqual({
      done: 0,
      total: 4,
    });
    expect(legalPageStatus('e', undefined)).toBe('not-signed');
  });

  it('is not done when the published legal pages could not be read', () => {
    const answer = evaluateGate(base({ legalEnglish: null }));
    expect(answer.checks[4]).toEqual({
      id: 'legal-pages',
      done: false,
      required: true,
      progress: null,
    });
    expect(answer.legalPages[0]).toEqual({ page: 'terms', status: 'unavailable' });
  });

  it('shows a missing native review, and is ready without it', () => {
    const answer = evaluateGate(base({ nativeReviewSigned: false }));
    expect(answer.checks[5]).toEqual({
      id: 'native-review',
      done: false,
      required: false,
      progress: null,
    });
    expect(answer).toMatchObject({ ready: true, checksLeft: 0 });
  });
});
