import { parseCategory, parseTag } from './taxonomy';

const market = { defaultLocale: 'en-AU', supportedLocales: ['en-AU', 'ms-MY'] };

describe('categories', () => {
  it('needs the default locale name and refuses a locale the Market does not support', () => {
    const ok = parseCategory(
      { slug: 'recipes', names: { 'en-AU': 'Recipes' }, position: 3 },
      market,
      { slug: 'required' },
    );
    expect(ok.category).toEqual({
      slug: 'recipes',
      names: new Map([['en-AU', 'Recipes']]),
      texts: null,
      position: 3,
      parentId: undefined,
      shown: null,
      coverImageId: undefined,
    });
    expect(
      parseCategory({ slug: 'recipes', names: { 'ms-MY': 'Resipi' } }, market, { slug: 'required' })
        .problems,
    ).toEqual([{ path: 'names.en-AU', code: 'required' }]);
    expect(
      parseCategory({ slug: 'recipes', names: { 'en-AU': 'R', 'fr-FR': 'R' } }, market, {
        slug: 'required',
      }).problems,
    ).toEqual([{ path: 'names.fr-FR', code: 'locale' }]);
  });

  it('refuses a bad slug and markup in a name', () => {
    expect(
      parseCategory({ slug: 'Bad', names: { 'en-AU': 'x' } }, market, { slug: 'required' })
        .problems,
    ).toEqual([{ path: 'slug', code: 'format' }]);
    expect(
      parseCategory({ slug: 'ok', names: { 'en-AU': '<b>' } }, market, { slug: 'required' })
        .problems,
    ).toEqual([{ path: 'names.en-AU', code: 'markup' }]);
  });

  it('takes an optional new slug, the tree place, the switch, the cover and page texts on update', () => {
    const parent = '0190a0a0-0000-7000-8000-000000000001';
    const parsed = parseCategory(
      {
        slug: 'quick-dinners',
        names: { 'en-AU': 'Quick dinners', 'ms-MY': 'Makan malam cepat' },
        texts: { 'en-AU': { description: ' Ready in 30 minutes. ', seoTitle: null } },
        parentId: parent,
        shown: false,
        coverImageId: null,
      },
      market,
      { slug: 'optional' },
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.category).toMatchObject({
      slug: 'quick-dinners',
      parentId: parent,
      shown: false,
      coverImageId: null,
      position: null,
    });
    expect(parsed.category!.texts!.get('en-AU')).toEqual({
      description: 'Ready in 30 minutes.',
      seoTitle: null,
      seoDescription: null,
    });
    const kept = parseCategory({ names: { 'en-AU': 'x' } }, market, { slug: 'optional' });
    expect(kept.category).toMatchObject({ slug: null, texts: null, parentId: undefined });
  });

  it('refuses texts of a locale without a name, long or marked-up texts, and bad ids', () => {
    expect(
      parseCategory(
        {
          names: { 'en-AU': 'x' },
          texts: {
            'ms-MY': { description: 'x' },
            'en-AU': { seoTitle: 'x'.repeat(71), description: 'a <b>', other: 'x' },
          },
          parentId: 'nope',
          coverImageId: 7,
          shown: 'yes',
        },
        market,
        { slug: 'optional' },
      ).problems,
    ).toEqual([
      { path: 'texts.ms-MY', code: 'locale' },
      { path: 'texts.en-AU.other', code: 'unknown-field' },
      { path: 'texts.en-AU.description', code: 'markup' },
      { path: 'texts.en-AU.seoTitle', code: 'length' },
      { path: 'parentId', code: 'format' },
      { path: 'shown', code: 'type' },
      { path: 'coverImageId', code: 'type' },
    ]);
  });
});

describe('tags', () => {
  it('makes the slug from the name when none is given', () => {
    expect(parseTag({ name: 'Slow Cooker' }).tag).toEqual({
      name: 'Slow Cooker',
      slug: 'slow-cooker',
    });
    expect(parseTag({ name: 'Eid', slug: 'eid-2026' }).tag).toEqual({
      name: 'Eid',
      slug: 'eid-2026',
    });
  });

  it('refuses a name with no usable slug and markup', () => {
    expect(parseTag({ name: '!!' }).problems).toEqual([{ path: 'slug', code: 'required' }]);
    expect(parseTag({ name: '<i>' }).problems).toEqual([{ path: 'name', code: 'markup' }]);
  });
});
