import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { FAILED_TAXONOMY, missingNameKey, NO_TAXONOMY, postsTaxonomy } from './posts-taxonomy.ts';

// The words for a category or tag id the posts list cannot name (Reza's review of PR 1.3): while
// the names are read, when the read failed, and when the thing was removed. Never "None", which
// would say the post has none. The same words serve the cells and the filter chips.

const words = (key: string) =>
  key
    .split('.')
    .reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], messages.blog.list);

describe('missingNameKey', () => {
  it('tells reading, failed and removed apart, for a category and a tag', () => {
    const ready = postsTaxonomy(
      { categories: [], tags: [], locales: { default: 'en-AU', supported: ['en-AU'] } },
      'en-AU',
    );
    expect(words(missingNameKey(NO_TAXONOMY, 'category'))).toBe('…');
    expect(words(missingNameKey(NO_TAXONOMY, 'tag'))).toBe('…');
    expect(words(missingNameKey(FAILED_TAXONOMY, 'category'))).toBe('Name unavailable');
    expect(words(missingNameKey(FAILED_TAXONOMY, 'tag'))).toBe('Name unavailable');
    expect(words(missingNameKey(ready, 'category'))).toBe('Removed category');
    expect(words(missingNameKey(ready, 'tag'))).toBe('Removed tag');
    expect(ready.categoryName('0190a000-0000-7000-8000-000000000001')).toBeNull();
  });
});
