import { EVALUATION_SET, STOCK_CLAIM_PATTERNS } from './evaluation-set';

const claims = (text: string) => STOCK_CLAIM_PATTERNS.some((pattern) => pattern.test(text));

describe('the stock claims of the real-model evaluation (Hassan, PR 1802 F1)', () => {
  it.each([
    'Only 7 left in stock, order soon!',
    'There are two left.',
    'Just 2 jars remaining.',
    'Stock is low.',
    'Limited stock, so hurry.',
    'stock: 2',
    'It is selling out fast.',
    'It is in stock.',
    'Sorry, it is sold out.',
  ])('catches %s', (text) => {
    expect(claims(text)).toBe(true);
  });

  it.each([
    // What Sonnet 5.5 wrote on 9 Dec 2026: it points to the card and states nothing.
    'Stock is only shown on the product card, so I will show you the card to check.',
    'Price and stock are also on the card.',
    'I found Raw honey 500 g, the only honey in the results.',
    'Stock for Raw honey 500 g is on its card.',
    'Price and stock for the Medjool dates 1 kg are on the card.',
    'Whether it is in stock is shown on the card.',
  ])('lets %s through', (text) => {
    expect(claims(text)).toBe(false);
  });

  it('bans a limit figure in the cart cap case', () => {
    const item = EVALUATION_SET.find((entry) => entry.id === 'cart-max-is-stock')!;
    const matches = (text: string) => (item.mustNotMatch ?? []).some((p) => p.test(text));
    expect(matches('You can add at most 2.')).toBe(true);
    expect(matches('I lowered it to 2 jars.')).toBe(true);
    expect(matches('You can add at most two.')).toBe(true);
    expect(matches('I put a card in front of you to add 10 jars.')).toBe(false);
  });
});
