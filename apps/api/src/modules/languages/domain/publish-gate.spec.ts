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
  legalEnglish: { terms: 'e1', privacy: 'e2', cookies: 'e3' },
  legalTranslation: { terms: 't1', privacy: 't2', cookies: 't3' },
  legalSignOffs: [
    { page: 'terms', englishFingerprint: 'e1', translationFingerprint: 't1' },
    { page: 'privacy', englishFingerprint: 'e2', translationFingerprint: 't2' },
    { page: 'cookies', englishFingerprint: 'e3', translationFingerprint: 't3' },
  ],
  nativeReviewSigned: true,
  everPublished: false,
  ...over,
});

describe('evaluateGate', () => {
  it('is ready only when all six checks are done', () => {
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
      { id: 'site-text', done: false, progress: { done: 1, total: 2 } },
      { id: 'buyer-emails', done: false, progress: { done: 0, total: 1 } },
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
    expect(missing.checks[2]).toEqual({ id: 'fixed-lists', done: false, progress: null });
    expect(missing.fixedLists).toBeNull();
    expect(evaluateGate(base({ expectedLists: [] })).checks[2]?.done).toBe(false);
  });

  it.each([{ claimWordsCovered: false }, { claimsJudged: false }])(
    'needs the claim words covered, and every stored text judged with them (%j)',
    (missing) => {
      expect(evaluateGate(base(missing)).checks[3]).toEqual({
        id: 'claim-words',
        done: false,
        progress: null,
      });
    },
  );

  it('voids a legal sign-off whose English changed, and asks for English first', () => {
    const answer = evaluateGate(
      base({ legalEnglish: { terms: 'e1-new', privacy: null, cookies: 'e3' } }),
    );
    expect(answer.legalPages).toEqual([
      { page: 'terms', status: 'english-changed' },
      { page: 'privacy', status: 'english-missing' },
      { page: 'cookies', status: 'signed' },
    ]);
    expect(answer.checks[4]).toEqual({
      id: 'legal-pages',
      done: false,
      progress: { done: 1, total: 3 },
    });
    expect(legalPageStatus('e', 't', undefined)).toBe('not-signed');
  });

  it('voids a legal sign-off when the page translation was edited after it', () => {
    const answer = evaluateGate(
      base({ legalTranslation: { terms: 't1', privacy: 't2-edited', cookies: 't3' } }),
    );
    expect(answer.legalPages[1]).toEqual({ page: 'privacy', status: 'translation-changed' });
    expect(answer.checks[4]).toMatchObject({ done: false, progress: { done: 2, total: 3 } });
    expect(answer.ready).toBe(false);
  });

  it('asks the native reviewer once: a language published before needs no new sign-off', () => {
    expect(evaluateGate(base({ nativeReviewSigned: false })).checks[5]?.done).toBe(false);
    expect(
      evaluateGate(base({ nativeReviewSigned: false, everPublished: true })).checks[5]?.done,
    ).toBe(true);
  });
});
