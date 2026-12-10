import { describe, expect, it } from 'vitest';
import { withListSuggestions } from './draft-content.ts';

describe('the country list suggestion in the form (core group phase 3)', () => {
  const suggestion = { code: 'country-of-origin', from: 'Malaysia', value: 'my' };

  it('puts the offered list value in place of the stored text', () => {
    const inputs = { 'country-of-origin': 'Malaysia', brand: 'Acme' };
    expect(withListSuggestions(inputs, [suggestion])).toEqual({
      'country-of-origin': 'my',
      brand: 'Acme',
    });
  });

  it('keeps a value changed since, and the same object when nothing is offered', () => {
    const changed = { 'country-of-origin': 'nz' };
    expect(withListSuggestions(changed, [suggestion])).toBe(changed);
    expect(withListSuggestions(changed, [])).toBe(changed);
  });
});
