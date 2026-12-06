import { checkTranslation, describePlaceholders, shapeOf, MessageSyntaxError } from './icu';

const EN = ['one', 'other'];
const AR = ['zero', 'one', 'two', 'few', 'many', 'other'];
const codes = (english: string, translation: string, plural = EN): string[] =>
  checkTranslation(english, translation, plural).map(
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
    expect(codes(en, arabic, AR)).toEqual([]);
    expect(codes(en, '{count, plural, one {#} other {#}}', AR)).toEqual(
      expect.arrayContaining(['icu.plural-forms:count:zero', 'icu.plural-forms:count:many']),
    );
  });

  it('allows an exact branch only when the English has it', () => {
    const en = '{n, plural, =0 {none} one {# item} other {# items}}';
    expect(codes(en, '{n, plural, =0 {هیچ} one {#} other {#}}')).toEqual([]);
    expect(codes(en, '{n, plural, =1 {یک} one {#} other {#}}')).toContain('icu.plural-forms:n:=1');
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
    const problems = checkTranslation('Hi {name}', 'سلام {name', EN);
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
