import { addressesOf, draftFindings, isCopiedText, termsIn, type Glossary } from './draft-checks';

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

  it('finds an address whatever stands around it in the translation', () => {
    expect(errors('Starting with https://.', 'با https:// شروع می‌شود.')).toEqual([]);
    expect(errors('A page, such as /offers.', '例如/offers。')).toEqual([]);
    expect(errors('See https://example.com/a', '请看https://example.com/a。')).toEqual([]);
    expect(errors('See https://example.com/a', 'https://example.org/a')).toEqual(['link-changed']);
  });

  it.each([
    ['Open the page', 'صفحه را در x@evil.test باز کنید'],
    ['Open the page', '请打开/evil页面'],
    ['See https://example.com', 'https://example.com.evil.test'],
    ['See https://example.com', 'https://example.com و https://evil.test'],
    ['See /offers', '/offers-old'],
    ['See /offers', '/offers.evil'],
    ['Open the page', 'HTTPS://EVIL.TEST'],
    ['Open the page', 'www.evil.test/login'],
    ['Open the page', '//evil.test/a'],
    ['Open the page', 'https://شر.test'],
    ['See https://example.com', 'https://example.com@evil.test'],
  ])('refuses an address that the English does not have: %s, %s', (english, text) => {
    expect(errors(english, text)).toEqual(['link-changed']);
  });

  it('knows that a slash after a word is no address', () => {
    expect(errors('Price/kg', 'قیمت/kg')).toEqual([]);
    expect(errors('Price (see https://example.com)', '(https://example.com) قیمت')).toEqual([]);
  });

  it('reads a long text in one pass', () => {
    // Quadratic matching takes many seconds here, and the server reads uploaded files with it.
    const started = performance.now();
    for (const piece of ['a', 'a.', '/a-', 'www.', '//', 'a@'])
      addressesOf(piece.repeat(200_000 / piece.length));
    addressesOf(`//${'.'.repeat(200_000)}a`);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('refuses letters that show nothing', () => {
    expect(errors('Open', 'باز\u3164')).toEqual(['invisible']);
    expect(errors('Open', 'باز\u180e')).toEqual(['invisible']);
  });

  it('refuses invisible signs, and keeps the joiners of Persian and Hindi', () => {
    for (const sign of ['\u200e', '\u200f', '\u061c', '\u200b', '\ufeff', '\u{e0068}']) {
      expect(errors('Hello', `سلام${sign}`)).toEqual(['invisible']);
    }
    expect(errors('Hello', 'سلام\u200cها')).toEqual([]);
  });

  it('marks the English itself, unless it is a name or the word of the glossary', () => {
    const german = of('de', { Status: ['Status'] });
    expect(doubts('Save changes', 'Save changes', 'de', german)).toEqual(['english-left']);
    expect(doubts('Status', 'Status', 'de', german)).toEqual([]);
    expect(doubts('Google Pay', 'Google Pay', 'de', german)).toEqual([]);
  });

  it('marks a plural that lost its number', () => {
    const english = '{n, plural, one {# item} other {# items}}';
    expect(doubts(english, '{n, plural, one {یک مورد} other {چند مورد}}')).toEqual(['number:n']);
    expect(doubts(english, '{n, plural, other {件}}', 'ja', of('ja', {}))).toEqual(['number:n']);
    expect(doubts(english, '{n, plural, one {# مورد} other {# مورد}}')).toEqual([]);
  });

  it('measures only one form of a plural, inside a sentence too', () => {
    expect(
      doubts(
        'We will send you an email when your order is ready within {n, plural, one {# day} other {# days}}',
        'Kami akan menghantar e-mel apabila pesanan anda sedia dalam {n, plural, other {# hari}}',
        'ms',
        of('ms', {}),
      ),
    ).toEqual([]);
  });

  it('reads a certificate name joined by a hyphen', () => {
    expect(doubts('A halal-meat shop', 'فروشگاه گوشت حلال')).toEqual(['certificate-name:Halal']);
  });

  it('wants the word that people chose for a certificate name, and still marks it', () => {
    const chosen = of('fa', { ...FA.entries, Halal: ['حلال'], Organic: ['ارگانیک'] });
    const found = (text: string) => doubts('An organic shop', text, 'fa', chosen);
    expect(found('فروشگاه ارگانیک')).toEqual(['certificate-name:Organic']);
    expect(found('فروشگاه زیستی')).toEqual(['certificate-name:Organic', 'glossary:Organic']);
  });
});
