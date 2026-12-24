import {
  classifyRequirements,
  collectingRequirementsAdded,
  requirementsDiff,
  validateRequirements,
  type TypeRequirement,
} from './type-requirement';

// The requirements of a type revision (build brief 1.1a, R6, R18), with a two-language Market and
// a synthetic one-language Market.

const text = (key = 'site', over: Partial<TypeRequirement> = {}): TypeRequirement => ({
  key,
  kind: 'short-text',
  required: true,
  locales: {
    en: { title: 'Name of the site', help: 'As on the certificate.\nOne site only.' },
    ar: { title: 'اسم الموقع', help: null },
  },
  choices: [],
  ...over,
});
const choice = (over: Partial<TypeRequirement> = {}): TypeRequirement =>
  text('scope', {
    kind: 'choice',
    choices: [
      { key: 'whole-site', labels: { en: 'Whole site', ar: 'الموقع كله' } },
      { key: 'one-line', labels: { en: 'One line', ar: 'خط واحد' } },
    ],
    ...over,
  });
const zz = (over: Partial<TypeRequirement> = {}): TypeRequirement =>
  text('zed', { locales: { zz: { title: 'Zed site', help: null } }, ...over });

const LOCALES = ['en', 'ar'];
const problems = (list: TypeRequirement[], required = LOCALES, allowed = required) =>
  validateRequirements(list, required, allowed);

describe('validateRequirements', () => {
  it('accepts every kind, for both Markets, and none at all', () => {
    expect(problems([])).toEqual([]);
    expect(
      problems([
        text('declared', { kind: 'confirmation' }),
        text(),
        text('audited-on', { kind: 'date', required: false }),
        choice(),
        text('audit-report', { kind: 'file' }),
      ]),
    ).toEqual([]);
    expect(problems([zz()], ['zz'])).toEqual([]);
  });

  it('takes twelve and refuses a thirteenth', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => text(`q${i}`));
    expect(problems(many(12))).toEqual([]);
    expect(problems(many(13))).toEqual([{ code: 'type.requirements-too-many' }]);
  });

  it.each(['', 'a', 'Site', '1site', 'my site', 'site_name', 'x'.repeat(33)])(
    'refuses the key %j',
    (key) => {
      expect(problems([text(key)])).toEqual([
        { code: 'type.requirement-key-invalid', requirement: 0 },
      ]);
    },
  );

  it('refuses a repeated key and an unknown kind, by position', () => {
    expect(problems([text(), text()])).toEqual([
      { code: 'type.requirement-key-duplicate', requirement: 1 },
    ]);
    expect(problems([text('a1'), text('b1', { kind: 'email' as never })])).toEqual([
      { code: 'type.requirement-kind-invalid', requirement: 1 },
    ]);
  });

  it.each([
    ['choices on another kind', text('site', { choices: choice().choices })],
    ['no choices', choice({ choices: [] })],
    ['one choice', choice({ choices: choice().choices.slice(0, 1) })],
    ['a repeated choice', choice({ choices: [choice().choices[0]!, choice().choices[0]!] })],
    [
      'a bad choice key',
      choice({ choices: [choice().choices[0]!, { ...choice().choices[1]!, key: 'One line' }] }),
    ],
    [
      'eleven choices',
      choice({
        choices: Array.from({ length: 11 }, (_, i) => ({
          key: `c${i}`,
          labels: { en: `C ${i}`, ar: `C ${i}` },
        })),
      }),
    ],
  ])('refuses %s', (_label, requirement) => {
    expect(problems([requirement])).toContainEqual({
      code: 'type.requirement-choices-invalid',
      requirement: 0,
    });
  });

  it('wants a title in every required language, allows a Draft one and refuses the rest', () => {
    const en = { en: text().locales['en']! };
    expect(problems([text('site', { locales: en })])).toEqual([
      { code: 'type.requirement-locale-missing', requirement: 0, locale: 'ar' },
    ]);
    expect(problems([text('site', { locales: en })], ['en'], LOCALES)).toEqual([]);
    expect(problems([text()], ['en'], ['en'])).toEqual([
      { code: 'type.requirement-locale-not-supported', requirement: 0, locale: 'ar' },
    ]);
  });

  it('wants each choice labelled in exactly the languages of the requirement', () => {
    const [first, second] = choice().choices as [never, never];
    const problem = [{ code: 'type.requirement-text-invalid', requirement: 0, locale: 'ar' }];
    expect(problems([choice({ choices: [first, { key: 'two', labels: { en: 'Two' } }] })])).toEqual(
      problem,
    );
    // A label in a language the requirement itself is not written in.
    expect(
      problems(
        [choice({ locales: { en: text().locales['en']! }, choices: [first, second] })],
        ['en'],
        LOCALES,
      ),
    ).toEqual(problem);
  });

  it('refuses two choices that read the same', () => {
    const same = [
      { key: 'one', labels: { zz: 'Zed' } },
      { key: 'two', labels: { zz: 'zed' } },
    ];
    expect(problems([zz({ kind: 'choice', choices: same })], ['zz'])).toEqual([
      { code: 'type.requirement-text-invalid', requirement: 0, locale: 'zz' },
    ]);
  });

  it.each([
    ['an empty title', { title: '', help: null }],
    ['an over-long title', { title: 'x'.repeat(121), help: null }],
    ['a line break in the title', { title: 'Two\nlines', help: null }],
    ['markup in the title', { title: '<b>Site</b>', help: null }],
    ['a bidi character', { title: 'Site\u202e', help: null }],
    ['an over-long help', { title: 'Site', help: 'x'.repeat(301) }],
    ['markup in the help', { title: 'Site', help: '<a href=x>' }],
    ['a tab in the help', { title: 'Site', help: 'a\tb' }],
  ])('refuses %s', (_label, entry) => {
    expect(problems([zz({ locales: { zz: entry } })], ['zz'])).toEqual([
      { code: 'type.requirement-text-invalid', requirement: 0, locale: 'zz' },
    ]);
  });

  it('refuses a forbidden word in a title, a help or a label, also across a line break', () => {
    const forbidden = [{ code: 'type.requirement-forbidden-word', requirement: 0, locale: 'zz' }];
    for (const requirement of [
      zz({ locales: { zz: { title: 'Guaranteed safe', help: null } } }),
      zz({ locales: { zz: { title: 'Site', help: 'We guaran\ntee it' } } }),
      zz({
        kind: 'choice',
        choices: [
          { key: 'yes', labels: { zz: 'Guaranteed' } },
          { key: 'no', labels: { zz: 'Not sure' } },
        ],
      }),
    ]) {
      expect(problems([requirement], ['zz'])).toEqual(forbidden);
    }
  });

  it('does not trip on prototype-named locales', () => {
    expect(problems([text()], ['constructor'], ['constructor', ...LOCALES])).toEqual([
      { code: 'type.requirement-locale-missing', requirement: 0, locale: 'constructor' },
    ]);
  });
});

describe('classifyRequirements (R6)', () => {
  it('waits for a second admin on a removal, a lost required and another kind', () => {
    expect(classifyRequirements([text()], [])).toEqual(['requirement-removed']);
    expect(classifyRequirements([text()], [text('renamed')])).toEqual(['requirement-removed']);
    expect(classifyRequirements([text()], [text('site', { required: false })])).toEqual([
      'requirement-no-longer-required',
    ]);
    expect(classifyRequirements([zz()], [zz({ kind: 'file' })])).toEqual([
      'requirement-kind-changed',
    ]);
  });

  it('publishes an addition, a tightening, a new order and new words at once', () => {
    const optional = text('site', { required: false });
    expect(classifyRequirements([], [text(), choice()])).toEqual([]);
    expect(classifyRequirements([optional], [text()])).toEqual([]);
    expect(classifyRequirements([text(), choice()], [choice(), text()])).toEqual([]);
    expect(
      classifyRequirements([zz()], [zz({ locales: { zz: { title: 'Z', help: null } } })]),
    ).toEqual([]);
  });
});

describe('collectingRequirementsAdded (R18)', () => {
  it('counts added text and file requirements, and those turned into one', () => {
    expect(
      collectingRequirementsAdded(
        [text('kept'), text('was-date', { kind: 'date' })],
        [
          text('kept'),
          text('was-date'),
          text('new-text'),
          text('new-file', { kind: 'file' }),
          choice(),
        ],
      ),
    ).toEqual({ textRequirementsAdded: 2, fileRequirementsAdded: 1 });
    expect(collectingRequirementsAdded([text()], [])).toEqual({
      textRequirementsAdded: 0,
      fileRequirementsAdded: 0,
    });
  });
});

describe('requirementsDiff', () => {
  const diff = (before: TypeRequirement[], after: TypeRequirement[]) => {
    const { rules, texts } = requirementsDiff(before, after);
    return [...rules, ...texts];
  };

  it('lists every line of an added and a removed requirement; only the removal relaxes', () => {
    const lines = diff([zz()], [zz({ key: 'new' })]);
    expect(lines).toEqual([
      { path: 'requirements.zed', before: 'short-text', after: null, relaxes: true },
      { path: 'requirements.zed.required', before: true, after: null, relaxes: false },
      { path: 'requirements.new', before: null, after: 'short-text', relaxes: false },
      { path: 'requirements.new.required', before: null, after: true, relaxes: false },
      { path: 'requirements.zed.title.zz', before: 'Zed site', after: null, relaxes: false },
      { path: 'requirements.new.title.zz', before: null, after: 'Zed site', relaxes: false },
    ]);
  });

  it('marks a lost required and another kind as relaxing', () => {
    expect(diff([zz()], [zz({ required: false, kind: 'date' })])).toEqual([
      { path: 'requirements.zed', before: 'short-text', after: 'date', relaxes: true },
      { path: 'requirements.zed.required', before: true, after: false, relaxes: true },
    ]);
  });

  it('shows changed words, choices and both orders', () => {
    const [whole, line] = choice().choices as [never, never];
    const changed = choice({
      choices: [line, whole, { key: 'other', labels: { en: 'Other', ar: 'آخر' } }],
      locales: { ...choice().locales, en: { title: 'Scope', help: null } },
    });
    expect(
      diff([text(), choice()], [changed, text()]).map((l) => [l.path, l.before, l.after]),
    ).toEqual([
      ['requirements.scope.title.en', 'Name of the site', 'Scope'],
      ['requirements.scope.help.en', 'As on the certificate.\nOne site only.', null],
      ['requirements.scope.choices.other.ar', null, 'آخر'],
      ['requirements.scope.choices.other.en', null, 'Other'],
      ['requirements.scope.choice-order', 'whole-site, one-line', 'one-line, whole-site'],
      ['requirement-order', 'site, scope', 'scope, site'],
    ]);
  });

  it('is empty for the same requirements', () => {
    expect(diff([text(), choice()], [text(), choice()])).toEqual([]);
  });

  it('has a relaxing line exactly when the classification relaxes', () => {
    const variants = [
      [],
      [text()],
      [text('site', { required: false })],
      [text('site', { kind: 'file' })],
      [choice()],
    ];
    for (const before of variants) {
      for (const after of variants) {
        expect(diff(before, after).some((l) => l.relaxes)).toBe(
          classifyRequirements(before, after).length > 0,
        );
      }
    }
  });
});
