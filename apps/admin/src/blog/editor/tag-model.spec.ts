import { describe, expect, it } from 'vitest';
import { pickQuery, tagsOf, type TagOption } from './tag-model.ts';

const tag = (id: string, name: string): TagOption => ({
  id,
  name,
  slug: name.toLowerCase(),
  posts: 1,
});

describe('blog editor tag picker request', () => {
  it('sends the trimmed text and the picked ids, and nothing that is empty', () => {
    expect(pickQuery('  lamb roast ', ['a', 'b'])).toBe('q=lamb+roast&ids=a%2Cb');
    expect(pickQuery('', [])).toBe('');
    expect(pickQuery('   ', ['a'])).toBe('ids=a');
  });

  it('collects every tag an answer names, for the chips', () => {
    const answer = {
      matches: [tag('1', 'Lamb')],
      exact: tag('2', 'Eid'),
      exactMergedFrom: null,
      similar: [tag('3', 'Lamb recipes')],
      picked: [tag('4', 'Saffron')],
    };
    expect(tagsOf(answer).map((t) => t.id)).toEqual(['4', '1', '3', '2']);
    expect(tagsOf({ ...answer, exact: null }).map((t) => t.id)).toEqual(['4', '1', '3']);
  });
});
