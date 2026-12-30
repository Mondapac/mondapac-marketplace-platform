import type { Glossary } from './draft-checks';
import {
  glossaryFor,
  judgeDraft,
  planJob,
  readingId,
  recheckDraft,
  splitByWords,
  type JobText,
  type JudgeContext,
} from './draft-job';
import type { ManifestKey } from './manifest';

const GLOSSARY: Glossary = {
  terms: [{ term: 'Cart', group: 'Shopping', note: 'Where goods are collected.' }],
  entries: { Cart: ['سبد خرید', 'سبد'] },
  keep: [],
  certificateNames: ['Halal'],
};
const key = (name: string, english: string): ManifestKey => ({
  key: name,
  kind: 'site',
  english,
  fingerprint: `f:${english}`,
});
const CONTEXT: JudgeContext = {
  language: 'fa',
  pluralCategories: ['one', 'other'],
  glossary: GLOSSARY,
  claimsOf: (english, text) => ({
    english: english.includes('halal'),
    text: text.includes('حلال'),
  }),
  panel: false,
  verdicts: new Map(),
};
const TEXT: JobText = {
  id: 'f1',
  english: 'Open {name}',
  keys: ['a.open', 'b.open', 'c.open'],
  note: '',
  terms: [],
};
const same = (english: string, text: string) =>
  new Map([[readingId(english, text), { same: true } as const]]);

describe('planJob', () => {
  const job = planJob(
    [
      key('header.cart', 'Cart'),
      key('tabs.cart', 'Cart'),
      key('menu.href', '/help'),
      key('hi', 'Hi {name}'),
    ],
    GLOSSARY,
  );

  it('asks for a text once, with every place, its terms and its note', () => {
    expect(job.texts).toEqual([
      {
        id: 'f:Cart',
        english: 'Cart',
        keys: ['header.cart', 'tabs.cart'],
        note: '',
        terms: ['Cart'],
      },
      {
        id: 'f:Hi {name}',
        english: 'Hi {name}',
        keys: ['hi'],
        note: 'Keep as is: {name}',
        terms: [],
      },
    ]);
  });

  it('sets addresses apart', () => {
    expect(job.copied.map(({ english }) => english)).toEqual(['/help']);
  });

  it('hands over the texts that a specialist looks at later, and flags their drafts', () => {
    const { texts } = planJob([key('product.certificate-checked', 'Checked')], GLOSSARY);
    const flagged = (text: JobText, answer: string) =>
      judgeDraft(text, answer, CONTEXT).rows.map((row) => row.needsHumanReview);
    expect(texts.flatMap((text) => flagged(text, 'بررسی شد'))).toEqual([true]);
    expect(flagged(TEXT, 'باز کردن {name}')).toEqual([false, false, false]);
  });

  it('gives the translator only the terms of its part, the preferred word first', () => {
    expect(glossaryFor(job.texts, GLOSSARY)).toEqual([
      { term: 'Cart', note: 'Where goods are collected.', use: 'سبد خرید' },
    ]);
    expect(glossaryFor([], GLOSSARY)).toEqual([]);
  });

  it('gives the word for a certificate type only where a person has chosen one', () => {
    const texts = [key('home.lead', 'Meat from halal-certified shops')];
    expect(planJob(texts, GLOSSARY).texts[0]?.terms).toEqual([]);
    const chosen: Glossary = { ...GLOSSARY, entries: { ...GLOSSARY.entries, Halal: ['حلال'] } };
    expect(glossaryFor(planJob(texts, chosen).texts, chosen)).toMatchObject([
      { term: 'Halal', use: 'حلال' },
    ]);
  });
});

it('splitByWords keeps the order and starts a new part when one is full', () => {
  const texts = ['a b', 'c', 'd e f', 'g'].map((english) => ({ english }));
  expect(splitByWords(texts, 3).map((part) => part.map(({ english }) => english))).toEqual([
    ['a b', 'c'],
    ['d e f'],
    ['g'],
  ]);
  expect(splitByWords([], 3)).toEqual([]);
});

describe('judgeDraft', () => {
  it('gives one row per key, without a doubt once the second reading agrees', () => {
    const verdicts = same('Open {name}', 'باز کردن {name}');
    const judged = judgeDraft(TEXT, 'باز کردن {name}', { ...CONTEXT, verdicts });
    expect(judged.problems).toEqual([]);
    expect(judged.readings).toEqual([]);
    expect(judged.rows).toEqual(
      TEXT.keys.map((name) => ({
        key: name,
        fingerprint: 'f1',
        text: 'باز کردن {name}',
        doubts: [],
        details: '',
        needsHumanReview: false,
      })),
    );
  });

  it('marks a text that was not read twice, also when it changed after the reading', () => {
    const verdicts = same('Open {name}', 'باز کردن {name}');
    const judged = judgeDraft(TEXT, 'گشودن {name}', { ...CONTEXT, verdicts });
    expect(judged.rows[0]?.doubts).toEqual(['not-compared']);
    expect(judged.readings).toEqual([
      {
        id: readingId('Open {name}', 'گشودن {name}'),
        english: 'Open {name}',
        text: 'گشودن {name}',
        note: '',
      },
    ]);
  });

  it('marks another meaning and says why', () => {
    const verdicts = new Map([
      [readingId('Open {name}', 'بستن {name}'), { same: false, why: 'says close' } as const],
    ]);
    const judged = judgeDraft(TEXT, 'بستن {name}', { ...CONTEXT, verdicts });
    expect(judged.rows[0]?.doubts).toEqual(['meaning']);
    expect(judged.rows[0]?.details).toBe('meaning: says close');
    expect(judged.doubts).toEqual([{ id: 'f1', code: 'meaning', detail: 'says close' }]);
  });

  it('takes other words at single keys and judges them on their own', () => {
    const judged = judgeDraft(
      TEXT,
      { text: 'باز کردن {name}', except: { 'b.open': 'باز' } },
      CONTEXT,
    );
    expect(judged.rows.map((row) => row.key)).toEqual(['a.open', 'c.open']);
    expect(judged.problems).toEqual([
      expect.objectContaining({ id: 'f1', key: 'b.open', code: 'icu.placeholder-missing' }),
    ]);
  });

  it.each([
    [undefined, 'draft.missing'],
    [7, 'draft.invalid'],
    [{ text: 'باز کردن {name}' }, 'draft.invalid'],
    [{ text: 'باز کردن {name}', except: { a: 1 } }, 'draft.invalid'],
    [{ text: 'باز کردن {name}', except: { 'x.y': 'باز کردن {name}' } }, 'draft.key-unknown'],
    ['۳ {name}', 'draft.digits'],
  ])('gives no row for %j', (answer, code) => {
    const judged = judgeDraft(TEXT, answer, CONTEXT);
    expect(judged.rows).toEqual([]);
    expect(judged.problems.map((problem) => problem.code)).toEqual([code]);
  });

  it('refuses a new claim word on the site and marks it in a panel', () => {
    expect(judgeDraft(TEXT, 'حلال {name}', CONTEXT).problems).toEqual([
      { id: 'f1', code: 'claim.new-claim' },
    ]);
    const panel = judgeDraft(TEXT, 'حلال {name}', { ...CONTEXT, panel: true });
    expect(panel.rows[0]?.doubts).toEqual(['new-claim', 'not-compared']);
  });

  it('has a person look at every text whose English claims something', () => {
    const claim: JobText = { ...TEXT, english: 'A halal {name}' };
    expect(judgeDraft(claim, '{name} حلال', CONTEXT).rows[0]?.doubts).toContain('claim');
    expect(judgeDraft(claim, '{name} خوب', CONTEXT).rows[0]?.doubts).toContain('claim');
  });

  it('needs no second reading of a copied text', () => {
    const copied: JobText = { ...TEXT, english: '/help' };
    expect(judgeDraft(copied, '/help', CONTEXT).rows[0]?.doubts).toEqual([]);
  });
});

describe('recheckDraft', () => {
  it('leaves a text with open braces to the message check', () => {
    expect(
      recheckDraft({ language: 'fa', english: 'Pay {amount}', text: 'پرداخت {amount' }),
    ).toEqual({
      errors: [],
      doubts: [],
    });
  });

  const recheck = (english: string, text: string) =>
    recheckDraft({ language: 'fa', english, text });

  it('finds the errors and the doubts again that need no glossary', () => {
    expect(recheck('Read /help', 'بخوانید').errors).toEqual(['link-changed']);
    expect(recheck('Halal goods', 'کالای حلال').doubts).toEqual(['certificate-name']);
  });

  it('says nothing about names that stay in English', () => {
    expect(recheck('Pay with Stripe', 'پرداخت با Stripe')).toEqual({ errors: [], doubts: [] });
  });
});
