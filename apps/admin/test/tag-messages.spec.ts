import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';

// The tag texts promise only what the buyer site does (panel-site links PR 7): search finds a
// product by its tags' words, and there is no tag page yet (register FE-20261224-product-tag-page).

const textsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(textsOf)
      : [];

describe('the tag messages', () => {
  it('say that the intro and the address are not shown to buyers', () => {
    expect(messages.tags.form['intro-help']).toContain('Not shown to buyers yet');
    expect(messages.tags.form['slug-help']).toContain('buyers do not see it yet');
    expect(messages.tags.suggestions['slug-help']).toContain('buyers do not see it yet');
  });

  it('promise no tag page, page address or filter anywhere', () => {
    const texts = textsOf(messages.tags);
    expect(texts.length).toBeGreaterThan(100);
    expect(
      texts.filter((text) => /tag's page|page address|shown to shoppers|and filters/i.test(text)),
    ).toEqual([]);
  });
});
