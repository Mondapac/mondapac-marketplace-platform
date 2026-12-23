import { describe, expect, it } from 'vitest';
import { tagBody } from './taxonomy-model.ts';

describe('blog taxonomy model', () => {
  it('makes a tag body with or without an address', () => {
    expect(tagBody(' Eid ', '')).toEqual({ name: 'Eid' });
    expect(tagBody('Eid', ' eid-2026 ')).toEqual({ name: 'Eid', slug: 'eid-2026' });
  });
});
