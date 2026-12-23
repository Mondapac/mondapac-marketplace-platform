import { Temporal } from '@mondapac/shared-kernel';
import {
  countTags,
  isExactly,
  looksSimilar,
  matchesQuery,
  mergeResult,
  mergeSets,
  parseTagChange,
  slugFromName,
  textsAfter,
  type TagUse,
} from './tags';

// The pure rules of tags (blog upgrade PR 1.2). Two Market fixtures' languages: one with a single
// language and one with three.

const LANGS = [
  { defaultLocale: 'en-AU', supportedLocales: ['en-AU', 'fa', 'ar'] },
  { defaultLocale: 'de-ZZ', supportedLocales: ['de-ZZ'] },
] as const;

const at = (minutes: number) => Temporal.Instant.fromEpochMilliseconds(minutes * 60_000);

describe('slugFromName', () => {
  it('makes a slug from a name, accents removed, or nothing when too short', () => {
    expect(slugFromName('Café  Spice!')).toBe('cafe-spice');
    expect(slugFromName('Slow Cooker')).toBe('slow-cooker');
    expect(slugFromName('!!')).toBe('');
    expect(slugFromName('a'.repeat(50))).toHaveLength(40);
  });
});

describe.each(LANGS)('parseTagChange ($defaultLocale)', (languages) => {
  const main = languages.defaultLocale;

  it('reads a create body with one name or with names, and makes the slug', () => {
    expect(parseTagChange({ name: 'Slow Cooker' }, languages, 'create').change).toEqual({
      slug: 'slow-cooker',
      names: new Map([[main, 'Slow Cooker']]),
      descriptions: null,
    });
    expect(
      parseTagChange(
        { names: { [main]: 'Eid' }, slug: 'eid-2026', descriptions: { [main]: 'The feast.' } },
        languages,
        'create',
      ).change,
    ).toEqual({
      slug: 'eid-2026',
      names: new Map([[main, 'Eid']]),
      descriptions: new Map([[main, 'The feast.']]),
    });
  });

  it('refuses markup, a name and names together, a missing default name and unknown languages', () => {
    expect(parseTagChange({ name: '<i>' }, languages, 'create').problems).toEqual([
      { path: 'name', code: 'markup' },
    ]);
    expect(parseTagChange({ name: '!!' }, languages, 'create').problems).toEqual([
      { path: 'slug', code: 'required' },
    ]);
    expect(
      parseTagChange({ name: 'A', names: { [main]: 'A' } }, languages, 'create').problems,
    ).toContainEqual({ path: 'name', code: 'with-names' });
    expect(parseTagChange({ names: { xx: 'A' } }, languages, 'create').problems).toEqual([
      { path: 'names.xx', code: 'locale' },
    ]);
    expect(parseTagChange({ names: {} }, languages, 'create').problems).toEqual([
      { path: `names.${main}`, code: 'required' },
    ]);
    expect(parseTagChange({}, languages, 'update').problems).toEqual([{ path: '', code: 'empty' }]);
    expect(parseTagChange({ name: 'A' }, languages, 'update').problems).toEqual([
      { path: 'name', code: 'unknown-field' },
    ]);
    expect(parseTagChange({ slug: 'Not A Slug' }, languages, 'update').problems).toEqual([
      { path: 'slug', code: 'format' },
    ]);
  });
});

describe('textsAfter', () => {
  const stored = {
    name: 'Lamb',
    description: 'Lamb dishes.',
    translations: new Map([['fa', { name: 'بره', description: null }]]),
  };

  it('keeps what a change leaves out and drops a language left out of names', () => {
    expect(
      textsAfter(
        stored,
        { slug: null, names: null, descriptions: new Map([['fa', 'غذای بره']]) },
        'en-AU',
      ),
    ).toEqual({
      name: 'Lamb',
      description: 'Lamb dishes.',
      translations: new Map([['fa', { name: 'بره', description: 'غذای بره' }]]),
      strayDescriptions: [],
    });
    expect(
      textsAfter(
        stored,
        {
          slug: null,
          names: new Map([['en-AU', 'Lamb meals']]),
          descriptions: new Map([['ar', 'x']]),
        },
        'en-AU',
      ),
    ).toEqual({
      name: 'Lamb meals',
      description: 'Lamb dishes.',
      translations: new Map(),
      strayDescriptions: ['ar'],
    });
  });
});

describe('similar names and search', () => {
  it('finds the same letters with a plural s, or one name inside the other', () => {
    expect(looksSimilar('Lamb', 'lamb recipes')).toBe(true);
    expect(looksSimilar('Lambs', 'Lamb')).toBe(true);
    expect(looksSimilar('mid-autumn', 'Mid Autumn')).toBe(true);
    expect(looksSimilar('Eid', 'Saffron')).toBe(false);
    // Too short to be inside another name.
    expect(looksSimilar('ab', 'abc')).toBe(false);
  });

  it('matches every word in any name or the slug, and an exact name or slug', () => {
    const tag = { names: ['Lamb recipes', 'دستور بره'], slug: 'lamb-recipes' };
    expect(matchesQuery(tag, 'RECIPES lamb')).toBe(true);
    expect(matchesQuery(tag, 'بره')).toBe(true);
    expect(matchesQuery(tag, 'beef')).toBe(false);
    expect(matchesQuery(tag, '')).toBe(true);
    expect(isExactly(tag, 'lamb  Recipes')).toBe(true);
    expect(isExactly(tag, 'Lamb-recipes!')).toBe(true);
    expect(isExactly(tag, 'lamb')).toBe(false);
  });
});

describe('counts over the merge set', () => {
  const tags = [
    { id: 'lamb', mergedIntoId: null },
    { id: 'lamb-recipes', mergedIntoId: 'lamb' },
    { id: 'eid', mergedIntoId: null },
  ];
  const uses: TagUse[] = [
    {
      postId: 'p1',
      published: true,
      live: ['lamb', 'lamb-recipes'],
      open: [],
      liveAt: at(1),
      openAt: null,
    },
    {
      postId: 'p2',
      published: true,
      live: ['lamb-recipes'],
      open: ['eid'],
      liveAt: at(2),
      openAt: at(9),
    },
    {
      postId: 'p3',
      published: false,
      live: ['lamb'],
      open: ['lamb'],
      liveAt: at(3),
      openAt: at(5),
    },
  ];

  it('counts each post once, on the site and in all, with the last use', () => {
    const counts = countTags(mergeSets(tags), uses);
    expect(counts.get('lamb')).toEqual({ live: 2, all: 3, lastUsedAt: at(5) });
    // A merged tag counts its own posts.
    expect(counts.get('lamb-recipes')).toEqual({ live: 2, all: 2, lastUsedAt: at(2) });
    expect(counts.get('eid')).toEqual({ live: 0, all: 1, lastUsedAt: at(9) });
  });

  it('answers what a merge would give, with the posts that had more than one tag', () => {
    const sets = mergeSets([
      { id: 'lamb', mergedIntoId: null },
      { id: 'lamb-recipes', mergedIntoId: null },
      { id: 'eid', mergedIntoId: null },
    ]);
    expect(mergeResult('lamb', ['lamb-recipes'], sets, uses)).toEqual({
      live: 2,
      all: 3,
      overlap: 1,
    });
    expect(mergeResult('eid', ['lamb'], sets, uses)).toEqual({ live: 1, all: 3, overlap: 0 });
  });
});
