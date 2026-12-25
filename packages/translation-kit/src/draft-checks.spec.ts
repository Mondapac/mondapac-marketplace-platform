import { draftFindings, isCopiedText, termsIn, type Glossary } from './draft-checks';

const FA: Glossary = {
  terms: [
    { term: 'Order', group: 'Orders', check: false },
    { term: 'Order number', group: 'Orders' },
    { term: 'Delivery', group: 'Orders' },
    { term: 'Category', group: 'Catalogue' },
    { term: 'Cart', group: 'Shopping' },
  ],
  entries: {
    Order: ['سفارش'],
    'Order number': ['شمارهٔ سفارش'],
    Delivery: ['ارسال', 'تحویل'],
    Category: ['دسته‌بندی'],
    Cart: ['سبد خرید'],
  },
  keep: ['Mondapac', 'Google Pay'],
  certificateNames: ['Halal', 'Organic'],
};
const of = (language: string, entries: Glossary['entries']): Glossary => ({ ...FA, entries });

const doubts = (english: string, text: string, language = 'fa', glossary = FA) =>
  draftFindings({ language, english, text, glossary }).doubts.map(({ code, detail }) =>
    detail === undefined ? code : `${code}:${detail}`,
  );
const errors = (english: string, text: string) =>
  draftFindings({ language: 'fa', english, text, glossary: FA }).errors;

describe('termsIn', () => {
  const names = (english: string) => termsIn(english, FA.terms).map(({ term }) => term);

  it('finds a term as a word, in the plural too, and never inside another word', () => {
    expect(names('Show categories and deliveries')).toEqual(['Delivery', 'Category']);
    expect(names('A cartel reorders')).toEqual([]);
  });

  it('counts a longer term once, not the shorter one inside it', () => {
    expect(names('Your order number')).toEqual(['Order number']);
    expect(names('The order has an order number')).toEqual(['Order number', 'Order']);
  });

  it('does not read the name of a placeholder or a tag', () => {
    expect(names('Go to {cart} or <cart>back</cart>')).toEqual([]);
  });
});

describe('isCopiedText', () => {
  it.each([
    '/catalog/products',
    '#top',
    'https://example.com/a',
    '{count} / 1000',
    '—',
    '{a} · {b}',
  ])('copies %s', (english) => expect(isCopiedText(english)).toBe(true));
  it.each(['Cart', '{name}, {place}', '{a} → {b}', '{count, plural, one {# day} other {# days}}'])(
    'has %s translated',
    (english) => expect(isCopiedText(english)).toBe(false),
  );
  it('refuses a copied text that is not the English', () => {
    expect(errors('/help', '/fa/help')).toEqual(['link-changed']);
    expect(errors('/help', '/help')).toEqual([]);
  });
});

describe('draftFindings', () => {
  it('finds nothing in a good draft', () => {
    expect(doubts('Delivery to {suburb}', 'ارسال به {suburb}')).toEqual([]);
    expect(errors('Delivery to {suburb}', 'ارسال به {suburb}')).toEqual([]);
  });

  it('refuses digits that are not Latin, and a lost or changed address', () => {
    expect(errors('Add 3 items', '۳ کالا اضافه کنید')).toEqual(['digits']);
    expect(errors('Add 3 items', '٣ کالا اضافه کنید')).toEqual(['digits']);
    expect(errors('Write to help@example.com.', 'به ما بنویسید')).toEqual(['link-changed']);
    expect(errors('Write to help@example.com.', 'به help@example.com بنویسید.')).toEqual([]);
  });

  it('accepts every listed translation of a term, with other endings and marks', () => {
    expect(doubts('Delivery', 'تحویل')).toEqual([]);
    expect(doubts('Delivery', 'فرستادن')).toEqual(['glossary:Delivery']);
    expect(doubts('Categories', 'دسته بندی‌ها')).toEqual([]);
    const arabic = of('ar', { Cart: ['السلة'] });
    expect(doubts('In your cart', 'في سلتك', 'ar', arabic)).toEqual(['glossary:Cart']);
    expect(doubts('Two carts', 'سلة وسلة', 'ar', arabic)).toEqual([]);
    const german = of('de', { Delivery: ['Lieferung'] });
    expect(doubts('Deliveries', 'Lieferungen', 'de', german)).toEqual([]);
    const chinese = of('zh', { Cart: ['购物车'] });
    expect(doubts('In your cart', '在您的购物车中', 'zh', chinese)).toEqual([]);
  });

  it('leaves out a word with more than one meaning', () => {
    expect(doubts('In order to pay', 'برای پرداخت')).toEqual([]);
  });

  it('marks English that stayed, and not names, codes and addresses', () => {
    expect(doubts('Pick a suburb', 'محله (Suburb) را انتخاب کنید')).toEqual(['english-left']);
    expect(doubts('Pay with Google Pay', 'پرداخت با Google Pay')).toEqual([]);
    expect(doubts('The SKU', 'کد SKU')).toEqual([]);
    expect(doubts('See https://example.com/a', 'ببینید: https://example.com/a')).toEqual([]);
  });

  it('marks a run of English words in a language of Latin letters', () => {
    const malay = of('ms', {});
    const english = 'Your payment has not been taken yet';
    expect(doubts(english, 'Maaf, your payment has not been taken', 'ms', malay)).toEqual([
      'english-left',
    ]);
    expect(doubts(english, 'Bayaran anda belum diambil', 'ms', malay)).toEqual([]);
    expect(doubts('Email', 'Email', 'fil', malay)).toEqual([]);
  });

  it('marks a text that is far too long or too short', () => {
    expect(doubts('Save', 'ذخیره کنید و سپس به صفحهٔ بعد بروید')).toEqual(['length']);
    expect(doubts('We could not save this text. Check it and try again.', 'ذخیره نشد')).toEqual([
      'length',
    ]);
  });

  it('does not count the forms of a plural as length', () => {
    const arabic =
      '{n, plural, zero {# يوم متبقٍ} one {يوم واحد متبقٍ} two {يومان متبقيان} few {# أيام متبقية} many {# يومًا متبقيًا} other {# يوم متبقٍ}}';
    expect(
      doubts('{n, plural, one {# day left} other {# days left}}', arabic, 'ar', of('ar', {})),
    ).toEqual([]);
  });

  it('marks a text that names a certificate type', () => {
    expect(doubts('Show halal meat', 'نمایش گوشت حلال')).toEqual(['certificate-name:Halal']);
  });
});
