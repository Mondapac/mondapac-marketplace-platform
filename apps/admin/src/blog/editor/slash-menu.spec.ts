import { describe, expect, it } from 'vitest';
import { slashMatches, slashQuery } from './slash-menu.ts';

const names: Record<string, string> = {
  paragraph: 'Paragraph',
  heading: 'Heading',
  list: 'List',
  quote: 'Quote',
  tip: 'Tip',
  image: 'Image',
  product_cards: 'Product cards',
  seller_card: 'Seller card',
};
const nameOf = (type: string) => names[type] ?? type;

describe('slash menu', () => {
  it('reads a command only from a paragraph that starts with a slash and holds nothing else', () => {
    expect(slashQuery('/')).toBe('');
    expect(slashQuery('/Ti')).toBe('ti');
    expect(slashQuery('/product c')).toBe('product c');
    expect(slashQuery('a /tip')).toBeNull();
    expect(slashQuery('/tip\nmore')).toBeNull();
    expect(slashQuery('')).toBeNull();
    expect(slashQuery('/1/2')).toBeNull();
  });

  it('offers every type for a bare slash and filters by the start of a word', () => {
    expect(slashMatches('', nameOf)).toHaveLength(8);
    expect(slashMatches('ti', nameOf)).toEqual(['tip']);
    expect(slashMatches('card', nameOf)).toEqual(['product_cards', 'seller_card']);
    expect(slashMatches('seller', nameOf)).toEqual(['seller_card']);
    expect(slashMatches('zz', nameOf)).toEqual([]);
  });
});
