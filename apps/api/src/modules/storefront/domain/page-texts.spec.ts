import { checkTranslation } from '@mondapac/translation-kit';
import {
  icuLiteral,
  landingTextPrefix,
  pageTextsOf,
  sectionTitleKey,
  translatedLayout,
  translatedSlots,
  pageTextPrefix,
  plainOf,
  readMessage,
  spansFrom,
  spansMessage,
  wordsOf,
  type Span,
} from './page-texts';

const FA = { language: 'fa', pluralCategories: ['one', 'other'] };

describe('information page texts as translatable messages', () => {
  const tricky = "It's {not} <b>a tag</b> # and '' quotes";

  it('quotes any admin text so it is a valid message that reads back the same', () => {
    const message = icuLiteral(tricky);
    // The translation checks accept it as English, with no placeholder or tag to keep.
    expect(checkTranslation(message, 'متن', FA)).toEqual([]);
    expect(plainOf(message)).toBe(tricky);
  });

  it('keeps links as numbered tags a translator may move but not add, drop or re-point', () => {
    const english: Span[] = [
      { text: 'Read our' },
      { text: 'returns policy', href: '/help/returns' },
      { text: 'or' },
      { text: "the seller's page", href: 'https://example.com/x' },
      { text: '.' },
    ];
    const message = spansMessage(english);
    expect(message).toBe("Read our <l1>returns policy</l1> or <l3>the seller''s page</l3>.");
    expect(checkTranslation(message, '<l3>صفحه</l3> یا <l1>سیاست</l1>.', FA)).toEqual([]);
    expect(checkTranslation(message, '<l1>سیاست</l1>.', FA)).not.toEqual([]);
    expect(spansFrom('<l3>صفحه</l3> یا <l1>سیاست</l1>.', english)).toEqual([
      { text: 'صفحه', href: 'https://example.com/x' },
      { text: 'یا' },
      { text: 'سیاست', href: '/help/returns' },
      { text: '.' },
    ]);
    // A tag the English does not link, a placeholder or a broken tag keeps the English.
    expect(spansFrom('<l0>x</l0>', english)).toBeNull();
    expect(spansFrom('{name}', english)).toBeNull();
    expect(spansFrom('<l1>x', english)).toBeNull();
    expect(spansFrom('<l1>x</l3>', english)).toBeNull();
    expect(spansFrom('  ', english)).toBeNull();
  });

  it('reads quoting back as ICU does', () => {
    expect(readMessage("a '{b}' c''d '<'x'>'")).toEqual([{ text: "a {b} c'd <x>", tag: null }]);
    expect(readMessage('a < b')).toEqual([{ text: 'a < b', tag: null }]);
    expect(plainOf('<l0>x</l0>')).toBeNull();
  });

  it('puts a legal page under the legal prefix', () => {
    expect(pageTextPrefix('terms', true)).toBe('legal.terms.');
    expect(pageTextPrefix('help', false)).toBe('page.help.');
  });

  describe('home and landing page texts (page editor PR 5.1)', () => {
    const slots = [
      {
        key: 'main',
        kind: 'modules',
        width: 'full',
        modules: [
          {
            id: 'b1',
            module: 'banner',
            config: { title: 'Dates', subtitle: 'Fresh', ctaLabel: 'Shop', href: '/offers' },
          },
          {
            id: 's1',
            module: 'info-strip',
            config: { items: [{ icon: 'delivery', text: 'Free delivery' }, { icon: 'tax' }] },
          },
          { id: 't1', module: 'tiles', config: { items: [{ title: 'Nuts' }, { title: 'Oils' }] } },
          { id: 'p1', module: 'product-shelf', config: { title: 'Best sellers', limit: 6 } },
        ],
      },
    ] as never;

    it('names a landing page by its id, starting with a letter', () => {
      expect(landingTextPrefix('0198a000-0000-7000-8000-000000000001')).toBe(
        'page.l-0198a000-0000-7000-8000-000000000001.',
      );
      expect(landingTextPrefix('0198a000-0000-7000-8000-000000000001')).toMatch(
        /^page\.[a-z][a-z0-9-]{0,39}\.$/u,
      );
    });

    it('keeps the longest keys inside the languages key rule', () => {
      // languages' PAGE_KEY: the prefix `page.<name up to 40>.`, then 1 to 151 characters.
      const uuid = '0198a000-0000-7000-8000-000000000001';
      const prefix = landingTextPrefix(uuid);
      expect(prefix.length - 'page.'.length - 1).toBeLessThanOrEqual(40);
      const longest = [
        sectionTitleKey(prefix, uuid),
        `${prefix}${uuid}.b11.2`,
        `${prefix}${uuid}.t11`,
        `${prefix}${uuid}.a11`,
      ];
      for (const key of longest) expect(key.length - prefix.length).toBeLessThanOrEqual(151);
    });

    it('lists banner, strip, tile, shelf and section texts under stable keys', () => {
      const layout = {
        main: [
          { id: 'sec-1', title: "Today's deals" },
          { id: 'sec-2', title: null },
        ],
      } as never;
      const texts = pageTextsOf('page.home.', slots, layout);
      expect(texts.map((text) => text.key)).toEqual([
        sectionTitleKey('page.home.', 'sec-1'),
        'page.home.b1.title',
        'page.home.b1.subtitle',
        'page.home.b1.cta',
        'page.home.s1.i0',
        'page.home.t1.t0',
        'page.home.t1.t1',
        'page.home.p1.title',
      ]);
      expect(texts[0]!.english).toBe("Today''s deals");
    });

    it('translates the texts of the plan modules, never their program or numbers', () => {
      const programId = '0198a000-0000-7000-8000-000000000001';
      const plans = [
        {
          key: 'main',
          kind: 'modules',
          width: 'full',
          modules: [
            {
              id: 'c1',
              module: 'plan-cards',
              config: { title: 'Plans', programId, benefitCount: 4, ctaLabel: 'Join' },
            },
            {
              id: 'm1',
              module: 'my-membership',
              config: { programId, signedOutText: 'Sign in', signedInText: 'Your level' },
            },
            { id: 'q1', module: 'plan-comparison', config: { title: 'Compare', show: 'all' } },
            { id: 'k1', module: 'plan-calculator', config: { title: 'Which one?', start: 5 } },
          ],
        },
      ] as never;
      expect(pageTextsOf('page.club.', plans).map((text) => text.key)).toEqual([
        'page.club.c1.title',
        'page.club.c1.cta',
        'page.club.m1.out',
        'page.club.m1.in',
        'page.club.q1.title',
        'page.club.k1.title',
      ]);
      const out = translatedSlots('page.club.', plans, {
        'page.club.c1.cta': 'عضو شوید',
        'page.club.m1.out': 'وارد شوید',
      });
      expect(out[0]!.modules.map((entry) => entry.config)).toEqual([
        { title: 'Plans', programId, benefitCount: 4, ctaLabel: 'عضو شوید' },
        { programId, signedOutText: 'وارد شوید', signedInText: 'Your level' },
        { title: 'Compare', show: 'all' },
        { title: 'Which one?', start: 5 },
      ]);
    });

    it('puts translations in place and keeps links, icons and the English where missing', () => {
      const out = translatedSlots('page.home.', slots, {
        'page.home.b1.title': 'خرما',
        'page.home.b1.cta': 'بخرید',
        'page.home.s1.i0': 'ارسال رایگان',
        'page.home.t1.t1': 'روغن‌ها',
        // A message with a placeholder cannot be read back as plain text: English stays.
        'page.home.p1.title': 'Best {x}',
      });
      const mods = out[0]!.modules;
      expect(mods[0]!.config).toEqual({
        title: 'خرما',
        subtitle: 'Fresh',
        ctaLabel: 'بخرید',
        href: '/offers',
      });
      expect(mods[1]!.config).toEqual({
        items: [{ icon: 'delivery', text: 'ارسال رایگان' }, { icon: 'tax' }],
      });
      expect(mods[2]!.config).toEqual({ items: [{ title: 'Nuts' }, { title: 'روغن‌ها' }] });
      expect(mods[3]!.config).toEqual({ title: 'Best sellers', limit: 6 });
    });

    it('translates section titles by id and refuses one too long for the site', () => {
      const layout = {
        main: [
          { id: 'sec-1', title: 'Deals', preset: 'one' },
          { id: 'sec-2', title: 'More', preset: 'one' },
        ],
      } as never;
      const out = translatedLayout('page.home.', layout, {
        [sectionTitleKey('page.home.', 'sec-1')]: 'پیشنهادها',
        [sectionTitleKey('page.home.', 'sec-2')]: 'x'.repeat(81),
      });
      expect(out.main!.map((section) => section.title)).toEqual(['پیشنهادها', 'More']);
    });
  });

  describe('the words a buyer reads for a footer or menu text', () => {
    const words = (translation: string) => wordsOf({ k: translation }, 'k', 'Bread', 20);

    it('shows a Persian or Arabic translation that writes a half-space', () => {
      expect(words('نان\u200cها')).toBe('نان\u200cها');
      expect(words('ارسال\u200cرایگان')).toBe('ارسال\u200cرایگان');
      expect(words('کتاب\u200dخانه')).toBe('کتاب\u200dخانه');
      expect(words('۲۴\u200cساعته')).toBe('۲۴\u200cساعته');
    });

    it.each([
      ['a half-space inside a Latin word', 'Bre\u200cad'],
      ['a half-space at the start', '\u200cنان'],
      ['a half-space before a space', 'نان\u200c ها'],
      ['two half-spaces in a row', 'نان\u200c\u200cها'],
      ['a direction mark', 'نان\u200fها'],
      ['a zero-width space', 'نان\u200bها'],
      ['markup', 'نان <b>ها'],
    ])('keeps the English for %s', (_name, translation) => {
      expect(words(translation)).toBe('Bread');
    });
  });
});
