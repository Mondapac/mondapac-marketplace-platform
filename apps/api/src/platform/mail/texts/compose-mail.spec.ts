import { followingTexts } from '../../../../test/support/followed-texts';
import { composeMail, isValuePart, mailKey, partKey, withFooterLines } from './compose-mail';
import {
  NOTE_PART_TYPES,
  TEXT_PART_TYPES,
  VALUE_PART_TYPES,
  type MailPart,
  type MailTexts,
} from './mail-parts';
import { MAILS_WITH_PARTS, mailTextsOf, stateIdsOf, TYPED_MAILS } from './mail-registry';

const ID = 'test.every-part';
const part = (id: string, type: string, text: string, extra: object = {}): MailPart =>
  ({ id, type, name: id, text, lock: null, ...extra }) as unknown as MailPart;

/** A mail with every type of part. */
const EVERY: MailTexts = {
  family: 'order',
  samples: {},
  parts: [
    part('subject', 'subject', 'About {reference}', {
      slots: { allowed: ['reference', 'lines'], required: ['reference'] },
    }),
    part('heading', 'heading', 'A heading'),
    part('opening', 'paragraph', 'Good news: it works. More words.', { greeting: true }),
    part('reference', 'fact', 'Reference', { value: 'reference' }),
    part('carrier', 'fact', 'Carrier', { value: 'carrier', gap: 'line', optional: true }),
    part('items', 'items', 'Items', { value: 'items' }),
    part('refunded', 'amount', 'Refunded', { value: 'amount' }),
    part('refund-note', 'amount-note', 'Your bank may take a few days.'),
    part('lines', 'count', 'In your cart', { value: 'lines' }),
    part('lines-note', 'count-note', 'Nothing is reserved.', { gap: 'line' }),
    part('condition', 'info', 'If a seller cannot, we refund you.'),
    part('code', 'code', 'Your code', { value: 'code' }),
    part('safety', 'security', 'Never share it.', { gap: 'space' }),
    part('when', 'detail', 'Asked for on Monday.'),
    part('step', 'row', 'Bank account: Connect it: today'),
    part('step-two', 'row', '住所：確認', { gap: 'line' }),
    part('step-three', 'row', 'No label', { gap: 'line' }),
    part('button', 'button', 'View it', { value: 'url' }),
    part('button-note', 'button-note', 'you will be asked to sign in'),
    part('ignore', 'small-print', 'Ignore this if it was not you.'),
    part('footer', 'footer-line', 'Reply to this mail.'),
  ],
};
const VALUES = {
  reference: 'MP-1',
  carrier: 'Toll Ltd.',
  items: '- Tea x 2\n- Never share this: x x 1',
  amount: '$24.00',
  lines: '3',
  code: '482913',
  url: 'https://s.test/1',
};

describe('a mail made of typed parts', () => {
  const mail = composeMail(ID, EVERY, VALUES);

  it('has a sample of every part type here', () => {
    expect(new Set(EVERY.parts.map(({ type }) => type))).toEqual(
      new Set([...TEXT_PART_TYPES, ...VALUE_PART_TYPES, ...NOTE_PART_TYPES]),
    );
  });

  it('writes the plain text', () => {
    expect(mail.subject).toBe('About MP-1');
    expect(mail.text).toBe(
      [
        'A heading',
        '',
        'Good news: it works. More words.',
        '',
        'Reference: MP-1',
        'Carrier: Toll Ltd.',
        '',
        'Items:',
        '- Tea x 2',
        '- Never share this: x x 1',
        '',
        'Refunded: $24.00',
        '',
        'Your bank may take a few days.',
        '',
        'In your cart: 3',
        'Nothing is reserved.',
        '',
        'If a seller cannot, we refund you.',
        '',
        'Your code:',
        '482913 Never share it.',
        '',
        'Asked for on Monday.',
        '',
        'Bank account: Connect it: today',
        '住所：確認',
        'No label',
        '',
        'View it (you will be asked to sign in):',
        'https://s.test/1',
        '',
        'Ignore this if it was not you.',
        '',
        'Reply to this mail.',
        '',
      ].join('\n'),
    );
  });

  it('lays every part out by its type, and never by its words', () => {
    const { body, ...document } = mail.document;
    expect(body).not.toContain('Reply to this mail.');
    expect(document).toEqual({
      family: 'order',
      heading: 'A heading',
      preheader: 'It works.',
      blocks: [
        { kind: 'paragraph', text: 'Good news: it works. More words.' },
        {
          kind: 'facts',
          rows: [
            { label: 'Reference', value: 'MP-1' },
            { label: 'Carrier', value: 'Toll Ltd.' },
          ],
        },
        {
          kind: 'items',
          label: 'Items',
          items: [
            { name: 'Tea', quantity: '2' },
            { name: 'Never share this: x', quantity: '1' },
          ],
        },
        {
          kind: 'amount',
          label: 'Refunded',
          amount: '$24.00',
          notes: ['Your bank may take a few days.'],
        },
        { kind: 'count', label: 'In your cart', count: '3', note: 'Nothing is reserved.' },
        { kind: 'notice', tone: 'info', text: 'If a seller cannot, we refund you.' },
        { kind: 'paragraph', text: 'Your code:' },
        { kind: 'code', code: '482913' },
        { kind: 'notice', tone: 'security', text: 'Never share it.' },
        { kind: 'detail', text: 'Asked for on Monday.' },
        {
          kind: 'facts',
          rows: [
            { label: 'Bank account', value: 'Connect it: today' },
            { label: '住所', value: '確認' },
          ],
        },
        { kind: 'paragraph', text: 'No label' },
      ],
      actions: [
        { label: 'View it', url: 'https://s.test/1', note: 'You will be asked to sign in.' },
      ],
      smallPrint: ['Ignore this if it was not you.'],
      footerLine: 'Reply to this mail.',
      marketingFooter: null,
    });
  });

  it('is laid out the same in another language', () => {
    const own = Object.fromEntries(
      EVERY.parts.map((entry) => [
        partKey(ID, entry),
        entry.type === 'subject'
          ? 'دربارهٔ {reference}'
          : `متن ${entry.id}${entry.text.includes(':') || entry.text.includes('：') ? ': واژه' : ''}`,
      ]),
    );
    const translated = composeMail(ID, EVERY, VALUES, followingTexts(ID, EVERY, own));
    expect(translated.translated).toBe(true);
    expect(translated.document.blocks.map(({ kind }) => kind)).toEqual(
      mail.document.blocks.map(({ kind }) => kind),
    );
    expect(translated.document.footerLine).toBe('متن footer');
  });

  it('leaves out an optional part without a value, and shows a forgotten value', () => {
    const left = ['carrier', 'reference'];
    const rest = Object.entries(VALUES).filter(([slot]) => !left.includes(slot));
    const { text } = composeMail(ID, EVERY, Object.fromEntries(rest));
    expect(text).not.toContain('Carrier');
    expect(text).toContain('Reference: {reference}');
  });

  const texts = (changed: Record<string, string>) =>
    Object.fromEntries(
      EVERY.parts.map((entry) => [partKey(ID, entry), changed[entry.id] ?? entry.text]),
    );

  it.each([
    // The save check reads ICU, where a quoted slot is plain words; the mail would fill it.
    ['a quoted slot in the subject', { subject: "{reference} '{amount}'" }],
    ['a slot in a label', { reference: 'Reference {items}' }],
    ['a slot in a button', { button: 'View {url}' }],
    ['a slot in a paragraph that has none', { opening: 'Hello {code}' }],
    ['a required slot left out', { subject: 'About your order' }],
  ])('sends the default text for a translation with %s', (_name, changed) => {
    expect(composeMail(ID, EVERY, VALUES, followingTexts(ID, EVERY, texts(changed)))).toEqual(mail);
  });

  it('takes a translation that uses the slots of its part', () => {
    const own = texts({ subject: '{lines} x {reference}' });
    expect(composeMail(ID, EVERY, VALUES, followingTexts(ID, EVERY, own))).toMatchObject({
      subject: '3 x MP-1',
      translated: true,
    });
  });

  it.each(['subject', 'opening', 'footer'])(
    'sends the default text when the translation of %s was made from other English',
    (part) => {
      const own = followingTexts(ID, EVERY, texts({}));
      const follows = { ...own.follows, [`${ID}.${part}`]: '0123456789ab' };
      expect(composeMail(ID, EVERY, VALUES, own).translated).toBe(true);
      expect(composeMail(ID, EVERY, VALUES, { ...own, follows })).toEqual(mail);
      const others = Object.entries(own.follows).filter(([key]) => key !== `${ID}.${part}`);
      const rest = Object.fromEntries(others);
      expect(composeMail(ID, EVERY, VALUES, { ...own, follows: rest })).toEqual(mail);
    },
  );

  it('takes no slot from the prototype of the values', () => {
    const { subject } = composeMail(
      ID,
      {
        ...EVERY,
        parts: [
          part('subject', 'subject', '{constructor} {toString}', {
            slots: { allowed: ['constructor', 'toString'], required: [] },
          }),
        ],
      },
      {},
    );
    expect(subject).toBe('{constructor} {toString}');
  });

  it.each([
    ['ログインが必要です', 'ログインが必要です。'],
    ['需要登录', '需要登录。'],
    ['साइन इन करना होगा', 'साइन इन करना होगा।'],
    ['سيُطلب منك تسجيل الدخول', 'سيُطلب منك تسجيل الدخول.'],
    ['already a sentence!', 'Already a sentence!'],
  ])('ends a button note with the full stop of its script: %s', (note, sentence) => {
    const own = Object.fromEntries(
      EVERY.parts.map((entry) => [
        partKey(ID, entry),
        entry.type === 'button-note' ? note : entry.text,
      ]),
    );
    expect(
      composeMail(ID, EVERY, VALUES, followingTexts(ID, EVERY, own)).document.actions[0]?.note,
    ).toBe(sentence);
  });

  it('goes on with a paragraph in the same line, and starts another one otherwise', () => {
    const parts = [
      part('one', 'paragraph', 'One.'),
      part('two', 'paragraph', 'Two.', { gap: 'space' }),
      part('three', 'paragraph', 'Three.', { gap: 'line' }),
    ];
    const { text, document } = composeMail(ID, { ...EVERY, parts }, {});
    expect(text).toBe('One. Two.\nThree.\n');
    expect(document.blocks).toEqual([
      { kind: 'paragraph', text: 'One. Two.' },
      { kind: 'paragraph', text: 'Three.' },
    ]);
  });

  describe('with rows that the platform writes from its phrases', () => {
    const slots = { allowed: ['who'], required: ['who'] };
    const listed: MailTexts = {
      family: 'account',
      samples: {},
      parts: [
        part('subject', 'subject', 'S'),
        part('opening', 'paragraph', 'This changes:', { rows: 'rows' }),
      ],
      phrases: [{ id: 'better', text: '{who}: better', slots }],
    };
    const rows = (phrases: Readonly<Record<string, string>>) => ({
      rows: [phrases['better']!.replace('{who}', 'Gold'), '$5 off: gone', '{who} stays'].join('\n'),
    });
    const own = { subject: 'م', opening: 'تغییر:', better: '{who}: بهتر' };
    const keyed = (texts: Record<string, string>) =>
      Object.fromEntries(Object.entries(texts).map(([id, text]) => [`${ID}.${id}`, text]));

    it('shows a row with a short label as a fact and any other as a paragraph', () => {
      const { text, document } = composeMail(ID, listed, rows);
      expect(text).toBe('This changes:\n\nGold: better\n$5 off: gone\n{who} stays\n');
      expect(document.blocks).toEqual([
        { kind: 'paragraph', text: 'This changes:' },
        { kind: 'facts', rows: [{ label: 'Gold', value: 'better' }] },
        { kind: 'paragraph', text: '$5 off: gone' },
        { kind: 'paragraph', text: '{who} stays' },
      ]);
    });

    it.each(['Покупатели', 'Όλοι οι αγοραστές', '所有买家', 'همه'])(
      'reads the label of a row in any script: %s',
      (label) => {
        const { document } = composeMail(ID, listed, { rows: `${label}: 2` });
        expect(document.blocks.at(-1)).toEqual({ kind: 'facts', rows: [{ label, value: '2' }] });
      },
    );

    it('gives the phrases in the language of the mail', () => {
      const mail = composeMail(ID, listed, rows, followingTexts(ID, listed, keyed(own)));
      expect(mail.translated).toBe(true);
      expect(mail.text).toContain('Gold: بهتر');
    });

    it.each([
      ['missing', { subject: 'م', opening: 'تغییر:' }],
      ['without its value', { ...own, better: 'بهتر' }],
    ])('is English when a phrase is %s', (_name, texts) => {
      const translated = followingTexts(ID, listed, keyed(texts));
      expect(composeMail(ID, listed, rows, translated)).toEqual(composeMail(ID, listed, rows));
    });
  });

  const few = (...parts: MailPart[]): MailTexts => ({
    ...EVERY,
    parts: [part('subject', 'subject', 'S'), ...parts],
  });

  it('leaves out an optional text without the value it speaks of', () => {
    const lock = part('lock', 'paragraph', 'Locked for {duration}.', {
      slots: { allowed: ['duration'], required: ['duration'] },
      optional: true,
    });
    const texts = few(part('event', 'paragraph', 'It changed.'), lock);
    expect(composeMail(ID, texts, { duration: '48 hours' }).text).toBe(
      'It changed.\n\nLocked for 48 hours.\n',
    );
    for (const values of [{}, { duration: '' }] as Record<string, string>[]) {
      expect(composeMail(ID, texts, values).text).toBe('It changed.\n');
    }
    // One that is not optional shows what was forgotten.
    const needed = few({ ...lock, optional: undefined });
    expect(composeMail(ID, needed, {}).text).toContain('{duration}');
  });

  it('puts a code under its sentence, and never in the preview line', () => {
    const code = part('body', 'code', 'Enter this code:', { value: 'code', apart: true });
    const { text, document } = composeMail(ID, few(code), { code: '482913' });
    expect(text).toBe('Enter this code:\n\n482913\n');
    expect(document.blocks).toEqual([
      { kind: 'paragraph', text: 'Enter this code:' },
      { kind: 'code', code: '482913' },
    ]);
    expect(document.preheader).toBe('Enter this code.');
  });

  it('goes on in the paragraph before, with a space only where the script has one', () => {
    const two = (first: string, second: string) =>
      composeMail(
        ID,
        few(part('one', 'paragraph', first), part('two', 'paragraph', second, { gap: 'space' })),
        {},
      );
    expect(two('One.', 'Two.').text).toBe('One. Two.\n');
    expect(two('一。', '二。').text).toBe('一。二。\n');
    expect(two('One.', 'Two.').document.blocks).toEqual([{ kind: 'paragraph', text: 'One. Two.' }]);
    expect(two('一。', '二。').document.blocks).toEqual([{ kind: 'paragraph', text: '一。二。' }]);
  });

  it('has a translation key per part, per state, or shared by several mails', () => {
    const own = part('body', 'paragraph', 'Words');
    expect(partKey(mailKey('m', null), own)).toBe('m.body');
    expect(partKey(mailKey('m', 'late'), own)).toBe('m.late.body');
    const shared = part('footer', 'footer-line', 'Bye', { key: 'common.footer' });
    expect(partKey(mailKey('m', 'late'), shared)).toBe('common.footer');
    const texts = few(shared);
    const translated = { [`${ID}.subject`]: 'T', 'common.footer': 'Tschüss' };
    expect(composeMail(ID, texts, {}, followingTexts(ID, texts, translated))).toMatchObject({
      text: 'Tschüss\n',
      translated: true,
    });
  });

  it('puts the lines of the marketing footer under the document', () => {
    expect(withFooterLines(mail.document, '\n--\r\nYou agreed.\rStop: https://u.test\n')).toEqual({
      ...mail.document,
      marketingFooter: ['You agreed.', 'Stop: https://u.test'],
    });
  });
});

describe('an optional text and a value of several lines', () => {
  const texts: MailTexts = {
    family: 'account',
    parts: [
      part('subject', 'subject', 'S'),
      part('why', 'paragraph', 'Reason: {why}', {
        slots: { allowed: ['why'], required: ['why'] },
        optional: true,
      }),
      part('list', 'paragraph', '{list}', { slots: { allowed: ['list'], required: ['list'] } }),
    ],
    samples: {},
  };
  const compose = (values: Record<string, string>) => composeMail(ID, texts, values);

  it('leaves the text out without its value, missing or empty', () => {
    expect(compose({ list: 'a' }).text).toBe('a\n');
    expect(compose({ why: '', list: 'a' }).text).toBe('a\n');
    expect(compose({ why: 'b', list: 'a' }).text).toBe('Reason: b\n\na\n');
  });

  it('keeps the forgotten value of any other text visible', () => {
    expect(compose({}).text).toBe('{list}\n');
  });

  it('shows every line as a paragraph of its own', () => {
    const mail = compose({ list: 'a\nb' });
    expect(mail.text).toBe('a\nb\n');
    expect(mail.document.blocks).toEqual([
      { kind: 'paragraph', text: 'a' },
      { kind: 'paragraph', text: 'b' },
    ]);
  });

  it('does not end the preview line at a number or a symbol of a name', () => {
    expect(compose({ list: 'The brand "No. 5" is listed. Open it.' }).document.preheader).toBe(
      'The brand "No. 5" is listed.',
    );
  });
});

const slotsOf = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/gu)].map(([, name]) => name!);

/** What an admin may never change in the mails of PR 0.3; a promise or a limit left open is a mistake. */
it.each([
  ['welcome', { 'what-to-expect': 'condition' }],
  [
    'welcome-offer',
    {
      'how-it-works': 'condition',
      discount: 'data',
      minimum: 'data',
      cap: 'data',
      'can-change': 'condition',
    },
  ],
  ['coupon-ending', { ends: 'data', conditions: 'condition', 'button-note': 'shared' }],
  [
    'coupons-ending',
    { coupons: 'data', ends: 'data', conditions: 'condition', 'button-note': 'shared' },
  ],
  ['win-back', {}],
  ['points-change', { 'until-then': 'condition', 'button-note': 'shared' }],
  [
    'terms-change',
    { opening: 'condition', 'nothing-to-do': 'condition', 'not-agreed': 'condition' },
  ],
  [
    'credit-settled',
    {
      subject: 'safety',
      heading: 'safety',
      opening: 'safety',
      promo: 'data',
      'paid-back': 'data',
      'given-up': 'data',
      left: 'data',
      'not-agreed': 'safety',
    },
  ],
  [
    'credit-taken-back',
    {
      subject: 'safety',
      heading: 'safety',
      opening: 'safety',
      'taken-back': 'data',
      left: 'data',
      'look-again': 'safety',
    },
  ],
  ['points-ending', { opening: 'condition', 'keep-them': 'condition', 'button-note': 'shared' }],
])('locks the conditions, data and shared lines of %s', (id, locks) => {
  const { parts }: MailTexts = TYPED_MAILS[`notifications.${id}` as keyof typeof TYPED_MAILS];
  const locked = parts.filter(({ lock }) => lock !== null);
  expect(Object.fromEntries(locked.map((entry) => [entry.id, entry.lock]))).toEqual(locks);
});

const ALL_TEXTS = MAILS_WITH_PARTS.flatMap((id) =>
  stateIdsOf(id).map((stateId) => [id, stateId, mailTextsOf(id, stateId)!] as const),
);

describe.each(ALL_TEXTS)('the parts of %s (state %s)', (_id, _state, texts) => {
  it('have one subject, at most one heading, and ids of their own', () => {
    const { phrases = [] }: MailTexts = texts;
    const ids = [...texts.parts, ...phrases].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const count = (type: string) => texts.parts.filter((entry) => entry.type === type).length;
    expect(count('subject')).toBe(1);
    // Without a heading the layout shows the subject: a mail whose text opens with a sentence.
    expect(count('heading')).toBeLessThanOrEqual(1);
  });

  it('use only slots they declare, keep the required ones, and have a sample for each', () => {
    for (const entry of texts.parts) {
      const used = slotsOf(entry.text);
      const allowed = 'slots' in entry ? (entry.slots?.allowed ?? []) : [];
      const required = 'slots' in entry ? (entry.slots?.required ?? []) : [];
      expect(allowed).toEqual(expect.arrayContaining([...required, ...used]));
      expect(used).toEqual(expect.arrayContaining([...required]));
      const rows = 'rows' in entry ? [entry.rows] : [];
      const needed = [...allowed, ...rows, ...(isValuePart(entry) ? [entry.value] : [])];
      expect(Object.keys(texts.samples)).toEqual(expect.arrayContaining(needed));
    }
  });

  it('are written on one line, with no slot left in the sample mail', () => {
    for (const { text } of texts.parts) expect(text).toBe(text.replace(/\s+/gu, ' ').trim());
    const { subject, text } = composeMail('x', texts, texts.samples);
    expect(`${subject}\n${text}`).not.toMatch(/\{\w+\}/u);
  });

  it('lock the label of a value and a safety line; the words of a button may change, its link not', () => {
    for (const entry of texts.parts) {
      const label = isValuePart(entry) && entry.type !== 'button';
      // A shared text cannot be edited in one mail: the others say it under the same key.
      const shared = 'key' in entry;
      if (label || shared || entry.type === 'security') expect(entry.lock).not.toBeNull();
    }
  });
});

it.each(['', '-accepted', '-awaiting'])(
  'keeps "This is not a tax invoice." at the end of the order confirmation%s, out of an admin\'s reach',
  (state) => {
    const mail = `notifications.order-confirmation${state}` as keyof typeof TYPED_MAILS;
    expect((TYPED_MAILS[mail] as MailTexts).parts.at(-1)).toMatchObject({
      id: 'not-a-tax-invoice',
      text: 'This is not a tax invoice.',
      lock: 'condition',
    });
  },
);
