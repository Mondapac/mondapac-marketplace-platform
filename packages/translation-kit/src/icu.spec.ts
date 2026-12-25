import {
  checkTranslation,
  describePlaceholders,
  MessageSyntaxError,
  ONE_IS_NOT_ONLY_1,
  shapeOf,
} from './icu';

const EN = ['one', 'other'];
const AR = ['zero', 'one', 'two', 'few', 'many', 'other'];
const codes = (
  english: string,
  translation: string,
  pluralCategories = EN,
  language = 'fa',
): string[] =>
  checkTranslation(english, translation, { language, pluralCategories }).map(
    (p) => `${p.code}${p.detail ? ':' + p.detail : ''}`,
  );

describe('shapeOf', () => {
  it('reads placeholders, kinds, selects, plurals and tags', () => {
    const shape = shapeOf(
      "Hi {name}, {n, plural, =0 {none} one {# item} other {# items}} <b>{gender, select, male {he} other {they}}</b> {when, date, short} '{'quoted'}'",
    );
    expect([...shape.args.keys()].sort()).toEqual(['gender', 'n', 'name', 'when']);
    expect(shape.selects).toEqual([{ name: 'gender', branches: ['male', 'other'] }]);
    expect(shape.plurals[0]).toMatchObject({
      name: 'n',
      exact: ['=0'],
      categories: ['one', 'other'],
    });
    expect(shape.tags).toEqual(['b']);
    expect(shape.words.split(/\s+/u).filter(Boolean)).toEqual(
      'Hi , none # item # items he they {quoted}'.split(' '),
    );
  });

  it('treats apostrophes as ICU does', () => {
    expect(() => shapeOf("Don't {x} it''s")).not.toThrow();
    expect([...shapeOf("'{notAnArgument}' {real}").args.keys()]).toEqual(['real']);
  });

  it.each([
    '{',
    '{a',
    '{a,}',
    '{a, plural, one {x}}',
    '{a, select}',
    '<b>x',
    'x</b>',
    '}',
    '{a, foo}',
    '{a, plural, few {x} other {y}}x}',
  ])('refuses %j', (text) => {
    expect(() => shapeOf(text)).toThrow(MessageSyntaxError);
  });

  it('refuses nesting that is too deep', () => {
    expect(() => shapeOf('{a, select, other {'.repeat(12) + 'x' + '}}'.repeat(12))).toThrow();
  });
});

describe('checkTranslation', () => {
  it('accepts a faithful translation', () => {
    expect(codes('Hello {name}', 'سلام {name}')).toEqual([]);
    expect(codes('Read the <terms>terms</terms>', 'شرایط را بخوانید <terms>شرایط</terms>')).toEqual(
      [],
    );
  });

  it('refuses an empty text, controls and bidi controls', () => {
    expect(codes('Hi', '  ')).toEqual(['text.empty']);
    expect(codes('Hi', 'سلام\u0007')).toContain('text.control-character');
    expect(codes('Hi', 'سلام‮')).toContain('text.bidi-control');
    expect(codes('Hi', 'سلام⁧')).toContain('text.bidi-control');
  });

  it('keeps the zero-width non-joiner and line breaks', () => {
    expect(codes('Hi\nthere', 'می‌خواهم\nسلام')).toEqual([]);
  });

  it('checks placeholders by name and by kind', () => {
    expect(codes('Hi {name}', 'سلام')).toEqual(['icu.placeholder-missing:name']);
    expect(codes('Hi {name}', 'سلام {name} {other}')).toEqual(['icu.placeholder-extra:other']);
    expect(codes('Total {n, number}', 'جمع {n}')).toEqual(['icu.placeholder-type:n']);
  });

  it('checks select branches', () => {
    const en = '{g, select, male {he} female {she} other {they}}';
    expect(codes(en, '{g, select, male {او} female {او} other {آنها}}')).toEqual([]);
    expect(codes(en, '{g, select, male {او} other {آنها}}')).toEqual(['icu.select-branches:g']);
  });

  it('needs every plural form of the language and refuses others', () => {
    const en = '{count, plural, one {# item} other {# items}}';
    expect(codes(en, '{count, plural, one {# مورد} other {# مورد}}')).toEqual([]);
    expect(codes(en, '{count, plural, other {# مورد}}')).toEqual(['icu.plural-forms:count:one']);
    expect(codes(en, '{count, plural, one {#} few {#} other {#}}')).toEqual([
      'icu.plural-forms:count:few',
    ]);
    const arabic =
      '{count, plural, zero {لا شيء} one {واحد} two {اثنان} few {# أشياء} many {# شيئًا} other {# شيء}}';
    expect(codes(en, arabic, AR, 'ar')).toEqual([]);
    expect(codes(en, '{count, plural, one {#} other {#}}', AR, 'ar')).toEqual(
      expect.arrayContaining(['icu.plural-forms:count:zero', 'icu.plural-forms:count:many']),
    );
  });

  it('allows an exact branch when the English has it, and =1 always', () => {
    const en = '{n, plural, =0 {none} one {# item} other {# items}}';
    expect(codes(en, '{n, plural, =0 {هیچ} one {#} other {#}}')).toEqual([]);
    expect(codes(en, '{n, plural, =1 {یک} one {#} other {#}}')).toEqual([]);
    expect(codes(en, '{n, plural, =2 {دو} one {#} other {#}}')).toEqual(['icu.plural-forms:n:=2']);
    expect(codes('{n} items', '{n, plural, =1 {یک} one {#} other {#}}')).not.toEqual([]);
  });

  describe('the form "one" where it is used for more numbers than 1', () => {
    const en = '{n, plural, one {1 item} other {# items}}';

    it('must show the number', () => {
      expect(codes(en, '{n, plural, one {1 مورد} other {# مورد}}')).toEqual(['icu.plural-one:n']);
      expect(codes(en, '{n, plural, one {۱ مورد} other {# مورد}}')).toEqual(['icu.plural-one:n']);
      expect(codes(en, '{n, plural, one {یک مورد} other {# مورد}}')).toEqual(['icu.plural-one:n']);
      expect(codes(en, '{n, plural, one {# مورد} other {# مورد}}')).toEqual([]);
      expect(codes(en, '{n, plural, one {{n} مورد} other {# مورد}}')).toEqual([]);
      expect(codes(en, '{n, plural, =1 {یک مورد} one {# مورد} other {# مورد}}')).toEqual([]);
    });

    it('may be without one when no form shows it, or when the digits are not the count', () => {
      const words = '{n, plural, one {It goes} other {They go}}';
      expect(codes(words, '{n, plural, one {می‌رود} other {می‌روند}}')).toEqual([]);
      const limit = '{n, plural, one {Up to 100 letters} other {Up to 100 letters each}}';
      expect(codes(limit, '{n, plural, one {تا 100 حرف} other {هر کدام تا 100 حرف}}')).toEqual([]);
    });

    it('reads a nested count for its own form only', () => {
      const nested =
        '{a, plural, one {{b, plural, one {# x} other {# xs}}} other {{b, plural, one {# x} other {# xs}}}}';
      expect(codes(nested, nested)).toEqual([]);
    });

    it('stays free in the other languages', () => {
      expect(codes(en, '{n, plural, one {1 Artikel} other {# Artikel}}', EN, 'de')).toEqual([]);
    });

    it('knows the languages', () => {
      for (const language of 'fa ar zh hi ru it fil ms de el ko ja'.split(' ')) {
        const rules = new Intl.PluralRules(language);
        const more = Array.from({ length: 200 }, (_, n) => n).some(
          (n) => n !== 1 && rules.select(n) === 'one',
        );
        expect([language, ONE_IS_NOT_ONLY_1.has(language)]).toEqual([language, more]);
      }
    });
  });

  it('checks a nested plural inside a select', () => {
    const en = '{g, select, a {{n, plural, one {# x} other {# xs}}} other {none}}';
    expect(codes(en, '{g, select, a {{n, plural, one {#} other {#}}} other {هیچ}}')).toEqual([]);
    expect(codes(en, '{g, select, a {{n, plural, other {#}}} other {هیچ}}')).toEqual([
      'icu.plural-forms:n:one',
    ]);
  });

  it('keeps exactly the English rich tags and refuses other HTML', () => {
    expect(codes('See <b>this</b>', 'ببینید <i>این</i>')).toEqual(['icu.tags:i', 'icu.tags:b']);
    expect(codes('See this', 'ببینید <script>x</script>')).toEqual(['icu.tags:script']);
    expect(codes('See this', 'ببینید <!-- x -->')).toEqual(['icu.syntax']);
    expect(codes('See <b>this</b>', 'ببینید این')).toEqual(['icu.tags:b']);
  });

  it('reports a syntax error without echoing the text', () => {
    const problems = checkTranslation('Hi {name}', 'سلام {name', {
      language: 'fa',
      pluralCategories: EN,
    });
    expect(problems).toEqual([{ code: 'icu.syntax' }]);
  });
});

describe('describePlaceholders', () => {
  it('lists only real placeholders, never words inside branches', () => {
    const notes = describePlaceholders(
      '{count, plural, one {{You} has # item} other {{You} have # items}} {when, date}',
    );
    expect(notes).toEqual(
      [
        { name: 'count', kind: 'plural' },
        { name: 'when', kind: 'date' },
        { name: 'You', kind: 'argument' },
      ].sort((a, b) => (a.name < b.name ? -1 : 1)),
    );
  });

  it('answers nothing for text that does not parse', () => {
    expect(describePlaceholders('{broken')).toEqual([]);
  });
});

describe('every form of a plural, against the English', () => {
  const RU = ['one', 'few', 'many', 'other'];

  it('lets a language with more or fewer forms keep a tag that stands in the forms', () => {
    const english = 'In {n, plural, one {<b># place</b>} other {<b># places</b>}}';
    const russian =
      'В {n, plural, one {<b># месте</b>} few {<b># местах</b>} many {<b># местах</b>} other {<b># места</b>}}';
    expect(codes(english, russian, RU, 'ru')).toEqual([]);
    expect(codes(english, 'В <b>{n, plural, other {# мест}}</b>', ['other'], 'ja')).toEqual([]);
    expect(codes(english, russian.replace('<b># местах</b>', '# местах'), RU, 'ru')).toEqual([
      'icu.tags:b',
    ]);
  });

  it('lets a form one that also stands for other numbers follow the English other', () => {
    const english = '{n, plural, one {Approve {name}?} other {Approve # brands?}}';
    const of = (one: string) => `{n, plural, =1 {{name}?} one {${one}} other {# ?}}`;
    for (const language of ['fa', 'ru', 'fil', 'hi']) {
      const check = (one: string) =>
        checkTranslation(english, of(one), { language, pluralCategories: ['one', 'other'] });
      expect(check('# ?')).toEqual([]);
      expect(check('?')).toEqual([{ code: 'icu.plural-one', detail: 'n' }]);
    }
    // In Italian the form one is 1 alone.
    expect(
      checkTranslation(english, of('# ?'), {
        language: 'it',
        pluralCategories: ['one', 'other'],
      }),
    ).toEqual([{ code: 'icu.placeholder-missing', detail: 'name' }]);
  });

  it('holds an added =1 and every other form to the placeholders of the English', () => {
    const english = '{n, plural, one {# {name}} other {# {name}}}';
    const of = (added: string) => `{n, plural, =1 {${added}} one {# {name}} other {# {name}}}`;
    expect(codes(english, of('{name}'))).toEqual([]);
    expect(codes(english, of('رایگان'))).toEqual(['icu.placeholder-missing:name']);
    expect(codes(english, '{n, plural, one {#} other {# {name}}}')).toEqual([
      'icu.placeholder-missing:name',
    ]);
  });

  it('lets a form leave out what the English form leaves out', () => {
    const english = '{n, plural, =0 {None} one {{name}} other {{name} and # more}}';
    expect(codes(english, '{n, plural, =0 {هیچ} one {{name} و #} other {{name} و #}}')).toEqual([]);
    expect(codes(english, '{n, plural, one {{name} و #} other {{name} و #}}')).toEqual([]);
  });

  it('does not take a decimal or a thousands number for a one', () => {
    for (const number of ['1,000', '1.5', '2.1']) {
      const english = `{n, plural, one {up to ${number} g} other {up to ${number} g each}}`;
      expect(
        codes(english, `{n, plural, one {تا ${number} گرم} other {هر یک تا ${number} گرم}}`),
      ).toEqual([]);
    }
    expect(
      codes(
        '{n, plural, one {1 kg} other {1 kg each}}',
        '{n, plural, one {1 کیلو} other {هر یک 1 کیلو}}',
      ),
    ).toEqual([]);
  });
});
