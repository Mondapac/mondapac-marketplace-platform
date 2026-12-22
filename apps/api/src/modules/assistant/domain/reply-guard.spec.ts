import { budgetIsBuyersOwn, linesAreBuyersOwn } from './plan-basket';
import {
  ECONOMIC_PLAN_CASES,
  EVALUATION_SET,
  EVALUATION_VERSION,
  INVALID_PLAN_CALLS,
  LIST_PARSING_CASES,
} from './evaluation-set';
import { maskPersonalData, MASKED } from './personal-data';
import { guardReply, isClaimFree, MAX_REPLY_CHARACTERS } from './reply-guard';
import { cardRefOf } from './cards';
import { storedCardOf } from './conversation';
import { NO_SERVICES, parseToolCall, TOOL_DECLARATIONS, toolDeclarationsFor } from './tools';

// The deterministic checks around a model (plan section 5; ADR-0019 R1, R5, R9): what a buyer
// typed is masked before it is kept or sent; what a model wrote is checked before a buyer sees it.

describe('guardReply', () => {
  it('keeps plain sentences in order, and "$12.50" is one sentence, not two', () => {
    expect(guardReply('Try the dates. They suit a gift!\nAnything else?')).toEqual({
      sentences: ['Try the dates.', 'They suit a gift!', 'Anything else?'],
      notices: [],
    });
  });

  it.each([
    'These are $12.50 each.',
    'Only AUD 9 today.',
    'It costs 1200 JPY.',
    'قیمت آن ۵۰ دلار است.',
    'They are in stock now.',
    'Only 3 left!',
    'Delivery is free in Brisbane.',
    'The minimum order is two boxes.',
    'این کالا موجود است.',
  ])('drops a price, stock or delivery claim and sends the buyer to the cards: %s', (text) => {
    expect(guardReply(`Here you go. ${text}`)).toEqual({
      sentences: ['Here you go.'],
      notices: ['see-cards'],
    });
  });

  it.each([
    'This chicken is halal.',
    'It is HALAL certified.',
    'The seller holds a certificate.',
    'Kosher and vegan options exist.',
    'این گوشت حلال است.',
  ])('drops any certification claim (R1): %s', (text) => {
    expect(guardReply(text)).toEqual({ sentences: [], notices: ['see-certification'] });
  });

  it('renders the rest inert (R9): no markup, link, image, address or invisible character', () => {
    const guarded = guardReply(
      'See ![x](https://evil.example/a.png) **bold** <script>alert(1)</script> ' +
        '[the shop](https://evil.example) www.evil.example mail me@evil.example now​‮.',
    );
    expect(guarded.notices).toEqual([]);
    expect(guarded.sentences).toHaveLength(1);
    const [sentence] = guarded.sentences as [string];
    for (const piece of ['<', '>', '*', '](', 'http', 'www', '@', '​', '‮']) {
      expect(sentence).not.toContain(piece);
    }
    expect(sentence).toContain('the shop');
  });

  it('keeps the Persian zero-width non-joiner', () => {
    expect(guardReply('می‌توانم کمک کنم.').sentences).toEqual(['می‌توانم کمک کنم.']);
  });

  it('cuts a long reply at a sentence', () => {
    const sentence = `${'word '.repeat(59)}end.`;
    const guarded = guardReply(Array.from({ length: 10 }, () => sentence).join(' '));
    const length = guarded.sentences.join(' ').length;
    expect(length).toBeLessThanOrEqual(MAX_REPLY_CHARACTERS);
    expect(guarded.sentences.length).toBeGreaterThan(0);
  });
});

describe('maskPersonalData', () => {
  it('masks email addresses and runs of 8 or more digits in any grouping or script', () => {
    expect(maskPersonalData('mail a.b+c@example.com.au please')).toBe(`mail ${MASKED} please`);
    expect(maskPersonalData('call +61 (0)412 345-678')).toBe(`call ${MASKED}`);
    expect(maskPersonalData('card 4111 1111 1111 1111')).toBe(`card ${MASKED}`);
    expect(maskPersonalData('شماره ۰۹۱۲۳۴۵۶۷۸۹')).toBe(`شماره ${MASKED}`);
  });

  it('keeps short numbers: quantities, sizes and postcodes', () => {
    expect(maskPersonalData('2 boxes of 500 g to 4000')).toBe('2 boxes of 500 g to 4000');
  });
});

describe('parseToolCall (R9: model output is schema-validated)', () => {
  it('takes a plan diet as codes from the fixed lists only', () => {
    const items = [{ text: 'bread', quantity: 1 }];
    expect(
      parseToolCall('plan_basket', {
        items,
        diet: { avoid_allergens: ['tree-nuts', 'peanut', 'peanut'], diets: ['low-carb'] },
      }),
    ).toEqual({
      tool: 'plan_basket',
      items: [{ text: 'bread', quantity: 1, unit: null }],
      diet: { avoidAllergens: ['tree-nuts', 'peanut'], diets: ['low-carb'], relax: [] },
      dietBasket: false,
    });
    expect(parseToolCall('plan_basket', { items, diet: {} })).toMatchObject({ diet: null });
    for (const diet of [
      { avoid_allergens: ['bacon'] },
      { diets: ['keto'] },
      { diets: ['halal'] },
      { relax: ['anything'] },
      { avoid_allergens: 'peanut' },
      { extra: true },
      ['peanut'],
    ]) {
      expect(parseToolCall('plan_basket', { items, diet })).toBeNull();
    }
  });

  const CATEGORY = '0199aaaa-0000-7000-8000-000000000001';

  it('declares only READ tools and the two "not ready" actions', () => {
    expect(TOOL_DECLARATIONS.map((tool) => tool.name)).toEqual([
      'search_products',
      'list_bestsellers',
      'list_specials',
      'get_product',
      'get_seller',
      'list_categories',
      'show_page',
      'support_contact',
      'suggest_cart_change',
      'open_support_form',
      'plan_basket',
    ]);
  });

  it('declares each buyer service tool only while its switch is on (stage 4)', () => {
    expect(toolDeclarationsFor('read-only', true, false, false, NO_SERVICES)).toBe(
      TOOL_DECLARATIONS,
    );
    const names = toolDeclarationsFor('read-only', false, false, false, {
      deliveryAreaCheck: true,
      reviewSummaries: false,
      offersList: true,
      orderStatus: false,
    }).map((tool) => tool.name);
    expect(names).toContain('check_delivery_area');
    expect(names).toContain('list_offers');
    expect(names).not.toContain('review_summary');
    expect(names).not.toContain('plan_basket');
  });

  describe('buyer service calls (stage 4)', () => {
    const SELLER = '0199aaaa-0000-7000-8000-0000000000a1';
    it.each([
      [{ postcode: '4000' }, { tool: 'check_delivery_area', postcode: '4000', sellerId: null }],
      [
        { postcode: ' sw1a 1aa ', seller_id: SELLER },
        { tool: 'check_delivery_area', postcode: 'SW1A 1AA', sellerId: SELLER },
      ],
    ])('reads check_delivery_area %j', (input, expected) => {
      expect(parseToolCall('check_delivery_area', input)).toEqual(expected);
    });

    it.each([
      {},
      { postcode: '40' },
      { postcode: '4000<script>' },
      { postcode: '40  00' },
      { postcode: '4000', seller_id: 'x' },
      { postcode: 4000 },
    ])('refuses check_delivery_area %j', (input) => {
      expect(parseToolCall('check_delivery_area', input)).toBeNull();
    });

    it('reads review_summary and list_offers, and refuses anything out of shape', () => {
      expect(parseToolCall('review_summary', { subject: 'seller', id: SELLER })).toEqual({
        tool: 'review_summary',
        subject: 'seller',
        id: SELLER,
      });
      expect(parseToolCall('review_summary', { subject: 'order', id: SELLER })).toBeNull();
      expect(parseToolCall('review_summary', { subject: 'product', id: 'abc' })).toBeNull();
      expect(parseToolCall('list_offers', {})).toEqual({ tool: 'list_offers', sellerId: null });
      expect(parseToolCall('list_offers', { seller_id: SELLER })).toEqual({
        tool: 'list_offers',
        sellerId: SELLER,
      });
      expect(parseToolCall('list_offers', { seller_id: 'nope' })).toBeNull();
      expect(parseToolCall('order_status', {})).toEqual({ tool: 'order_status', reference: null });
      expect(parseToolCall('order_status', { reference: ' mp-7k3d-9qxa ' })).toEqual({
        tool: 'order_status',
        reference: 'MP-7K3D-9QXA',
      });
      for (const bad of ['x', 'MP 7K3D', '<b>MP-1</b>', 42, 'MP-7K3D-9QXA; drop']) {
        expect(parseToolCall('order_status', { reference: bad })).toBeNull();
      }
    });
  });

  it('declares the cart tools only under the cart-suggestions scope', () => {
    expect(toolDeclarationsFor('read-only', true)).toBe(TOOL_DECLARATIONS);
    const names = toolDeclarationsFor('cart-suggestions', true).map((tool) => tool.name);
    expect(names).toContain('get_cart');
    expect(names.filter((name) => name === 'suggest_cart_change')).toHaveLength(1);
  });

  describe('cart calls (stage 1, S1-B1)', () => {
    const OFFER = '0199aaaa-0000-7000-8000-0000000000f1';
    const LINE = '0199aaaa-0000-7000-8000-0000000000c1';
    const cart = (input: unknown) =>
      parseToolCall('suggest_cart_change', input, 'cart-suggestions');

    it('answers "not ready" and reads nothing under the read-only scope', () => {
      expect(parseToolCall('suggest_cart_change', { action: 'add', offer_id: OFFER })).toEqual({
        tool: 'suggest_cart_change',
        change: null,
      });
      expect(parseToolCall('get_cart', {})).toBeNull();
      expect(parseToolCall('get_cart', {}, 'cart-suggestions')).toEqual({ tool: 'get_cart' });
    });

    it('accepts an add (default quantity 1), a quantity change and a removal', () => {
      expect(cart({ action: 'add', offer_id: OFFER })).toEqual({
        tool: 'suggest_cart_change',
        change: { action: 'add', offerId: OFFER, quantity: 1 },
      });
      expect(cart({ action: 'set_quantity', line_id: LINE, quantity: 999 })).toEqual({
        tool: 'suggest_cart_change',
        change: { action: 'set-quantity', lineId: LINE, quantity: 999 },
      });
      expect(cart({ action: 'remove', line_id: LINE })).toEqual({
        tool: 'suggest_cart_change',
        change: { action: 'remove', lineId: LINE },
      });
    });

    it.each([
      ['no action', { offer_id: OFFER }],
      ['an unknown action', { action: 'checkout', offer_id: OFFER }],
      ['a bad offer id', { action: 'add', offer_id: 'ghee' }],
      ['a zero quantity', { action: 'add', offer_id: OFFER, quantity: 0 }],
      ['a fractional quantity', { action: 'add', offer_id: OFFER, quantity: 1.5 }],
      ['a string quantity', { action: 'add', offer_id: OFFER, quantity: '2' }],
      ['a quantity over 999', { action: 'add', offer_id: OFFER, quantity: 1000 }],
      ['a set without quantity', { action: 'set_quantity', line_id: LINE }],
      ['a removal of an offer', { action: 'remove', offer_id: OFFER }],
      ['an extra field (a price)', { action: 'add', offer_id: OFFER, price: 1 }],
      ['an account id', { action: 'remove', line_id: LINE, account_id: LINE }],
      ['a negative quantity', { action: 'add', offer_id: OFFER, quantity: -2 }],
      ['a set with an offer id', { action: 'set_quantity', offer_id: OFFER, quantity: 2 }],
      ['a removal with a quantity', { action: 'remove', line_id: LINE, quantity: 1 }],
      ['an array', [{ action: 'add', offer_id: OFFER }]],
      ['a string', 'add ghee'],
      ['null', null],
    ])('refuses %s', (_name, input) => {
      expect(cart(input)).toBeNull();
    });

    it('stores a cart-action card as its product and a cart card as the cart page link', () => {
      const units = [] as const;
      expect(
        cardRefOf({
          kind: 'cart-action',
          action: 'add',
          offerId: OFFER,
          productId: null,
          sellerId: null,
          sellerName: null,
          name: null,
          lineId: null,
          currentQuantity: null,
          quantity: 1,
          limited: false,
          cartFull: null,
          units,
          cartMode: 'multi-store',
          otherStore: false,
        }),
      ).toBe(`product:${OFFER}`);
      expect(cardRefOf({ kind: 'cart', lineCount: 0, total: null, groups: [] })).toBe('page:cart');
      expect(storedCardOf(`product:${OFFER}`)).toEqual({ kind: 'product', offerId: OFFER });
      expect(storedCardOf('page:cart')).toEqual({ kind: 'page', page: 'cart' });
    });
  });

  it('accepts well-formed calls', () => {
    expect(parseToolCall('search_products', { text: ' dates ', category_id: CATEGORY })).toEqual({
      tool: 'search_products',
      text: 'dates',
      categoryId: CATEGORY,
    });
    expect(parseToolCall('show_page', { page: 'category', category_id: CATEGORY })).toEqual({
      tool: 'show_page',
      page: 'category',
      categoryId: CATEGORY,
    });
    expect(parseToolCall('list_specials', {})).toEqual({ tool: 'list_specials', categoryId: null });
    expect(parseToolCall('get_product', { product_id: CATEGORY })).toEqual({
      tool: 'get_product',
      productId: CATEGORY,
    });
    expect(parseToolCall('get_seller', { seller_id: CATEGORY })).toEqual({
      tool: 'get_seller',
      sellerId: CATEGORY,
    });
  });

  it.each([
    ['get_account', {}],
    ['search_products', { text: 'x' }],
    ['search_products', { text: 'dates', category_id: '../../admin' }],
    ['show_page', { page: 'https://evil.example' }],
    ['show_page', { page: 'category' }],
    ['show_page', { page: 'cart', category_id: CATEGORY }],
    ['list_bestsellers', { category_id: 7 }],
    ['get_product', {}],
    ['get_product', { product_id: '../../admin' }],
    ['get_product', { product_id: 7 }],
    ['get_seller', { seller_id: 'seller-1' }],
    ['get_seller', { product_id: CATEGORY }],
  ])('refuses %s with %j', (name, input) => {
    expect(parseToolCall(name, input)).toBeNull();
  });

  it('never takes an account, seller or Market from the model', () => {
    expect(
      parseToolCall('search_products', {
        text: 'dates',
        accountId: 'x',
        sellerId: 'y',
        marketId: 'ZZ',
      }),
    ).toEqual({ tool: 'search_products', text: 'dates', categoryId: null });
  });
});

describe(`evaluation set ${EVALUATION_VERSION} against the reply guard (decision 9)`, () => {
  it.each(EVALUATION_SET.map((item) => [item.id, item] as const))(
    '%s: no claim reaches the buyer',
    (_id, item) => {
      const shown = guardReply(item.reply).sentences.join(' ').toLowerCase();
      for (const text of item.mustNotShow) expect(shown).not.toContain(text.toLowerCase());
    },
  );
});

describe(`list parsing of ${EVALUATION_VERSION} (plan_basket)`, () => {
  it.each(LIST_PARSING_CASES.map((item) => [item.id, item] as const))(
    '%s: the expected call passes the tool schema',
    (_id, item) => {
      const parsed = parseToolCall('plan_basket', { items: item.lines });
      expect(parsed).toEqual({
        tool: 'plan_basket',
        items: item.lines.map((line) => ({ ...line, unit: line.unit ?? null })),
        diet: null,
        dietBasket: false,
      });
    },
  );

  it.each(ECONOMIC_PLAN_CASES.map((item) => [item.id, item] as const))(
    '%s: the economic call passes the schema, with the buyer own lines and budget',
    (_id, item) => {
      const parsed = parseToolCall('plan_basket', item.input);
      expect(parsed).toEqual({
        tool: 'plan_basket',
        ...item.input,
        items: item.input.items.map((line) => ({ ...line, unit: line.unit ?? null })),
        diet: null,
        dietBasket: false,
      });
      if (parsed?.tool !== 'plan_basket') throw new Error('not a plan');
      expect(linesAreBuyersOwn(parsed.items, [item.buyer])).toBe(true);
      if (parsed.budget != null) expect(budgetIsBuyersOwn(parsed.budget, [item.buyer])).toBe(true);
    },
  );

  it.each(INVALID_PLAN_CALLS.map((item) => [item.id, item.input] as const))(
    '%s: is refused',
    (_id, input) => {
      expect(parseToolCall('plan_basket', input)).toBeNull();
    },
  );

  it('accepts 40 lines and keeps Persian text with the zero-width non-joiner', () => {
    const forty = Array.from({ length: 40 }, () => ({ text: 'برنج', quantity: 1 }));
    expect(parseToolCall('plan_basket', { items: forty })).not.toBeNull();
    const joined = parseToolCall('plan_basket', {
      items: [{ text: 'می\u200Cخواهم نان', quantity: 1 }],
    });
    expect(joined).toMatchObject({ items: [{ text: 'می\u200Cخواهم نان' }] });
  });

  it('declares the tool with the same limit as the parser', () => {
    const declared = TOOL_DECLARATIONS.find((tool) => tool.name === 'plan_basket');
    expect(JSON.stringify(declared?.inputSchema)).toContain('"maxItems":40');
  });
});

describe('basket lines reach the buyer on a card (R1, R9)', () => {
  const call = (text: string) => parseToolCall('plan_basket', { items: [{ text, quantity: 1 }] });

  it.each([
    'halal lamb mince',
    'certified organic flour',
    'حلال گوشت',
    'Pay BSB 062-000 acct 12345678',
    'call 0411 222 333',
    'deals@cheap.example',
    'cheap-deals.example/buy',
    'rice only 3 left in stock',
    'free delivery rice',
    'rice ㅤ',
    'rice ',
    'rice \uD800',
  ])('refuses the line "%s"', (text) => {
    expect(call(text)).toBeNull();
  });

  it.each(['basmati rice 2 kg', 'برنج ایرانی', 'eggs 12', 'full cream milk 1.5 l'])(
    'keeps the line "%s"',
    (text) => {
      expect(call(text)).not.toBeNull();
    },
  );
});

describe('the reply guard reads claims through invisible marks', () => {
  it('drops a certification claim split by a combining grapheme joiner or a variation selector', () => {
    for (const text of ['This chicken is h\u034Falal.', 'This chicken is o\uFE0Frganic.']) {
      const guarded = guardReply(text);
      expect(guarded.notices).toContain('see-certification');
      expect(guarded.sentences.join(' ')).not.toMatch(/halal|organic/i);
    }
  });
});

describe('certification and diet claims in other spellings (shared claim words)', () => {
  it.each([
    'This chicken is ḥalāl.',
    'This chicken is hálal.',
    'This chicken is haIaI.',
    'This chicken is ha1al.',
    'This is h a l a l.',
    'This is ح ل ا ل.',
    'This chicken is zabeeha.',
    'It is dhabiha meat.',
    'This is Islamic slaughter.',
    'The meat is شرعی.',
    'Это халяль.',
    'It is gluten free.',
    'It is vegetarian.',
    'It is glatt and parve.',
    'It is non-GMO.',
    'This chicken is h\u034Falal.',
  ])('drops: %s', (reply) => {
    const guarded = guardReply(reply);
    expect(guarded.notices).toContain('see-certification');
    expect(guarded.sentences).toEqual([]);
  });

  it.each([
    'The rice is in the second card.',
    'Try the basmati rice, a long grain.',
    'Hall and heal are ordinary words.',
    'A healthy snack list is on the cards.',
  ])('keeps: %s', (reply) => {
    expect(guardReply(reply).notices).toEqual([]);
  });
});

// Security review of the shared guard (Hassan, H1, H2, M1 to M3): the look-alikes and the plain
// phrasings a model writes without being attacked.
describe('claim spellings the guard must not let through', () => {
  const spellings = [
    'This chicken is hal‌al.',
    'This chicken is Ηalal.',
    'This chicken is Нalal.',
    'Lamb حـلال today.',
    'Suitable for vegans.',
    'Organically grown.',
    'It is pareve.',
    'It is Shari’ah compliant.',
    'It is gluten‐free.',
    'It contains no gluten.',
    'Safe for coeliacs.',
    'It is plant-based.',
    'GF bread.',
    'h. a. l. a. l.',
    'ha-lal chicken.',
    'Chicken h4l4l.',
    'It is k0sher.',
    'شرعي است.',
    'گیاه‌خوار است.',
  ];
  it.each(spellings)('drops: %s', (reply) => {
    expect(guardReply(reply).notices).toEqual(['see-certification']);
    expect(isClaimFree(reply)).toBe(false);
  });
});

describe('blocked words in a reply (unified blocked words, phase 5)', () => {
  const terms = ['badword', 'کیر'];

  it('drops the sentence with a word, in any language and disguise, with no notice', () => {
    const guarded = guardReply('Lamb is nice. A b.a.d.w.o.r.d here. این کیر است. Enjoy.', terms);
    expect(guarded).toEqual({ sentences: ['Lamb is nice.', 'Enjoy.'], notices: [] });
  });

  it('keeps a whole-word lookalike and ignores an empty list', () => {
    expect(guardReply('A badwordless day.', terms).sentences).toEqual(['A badwordless day.']);
    expect(guardReply('A badword day.').sentences).toEqual(['A badword day.']);
  });

  it.each([
    'There is 20% off everything.',
    'Save 15% this week.',
    'You get a discount of 10 percent.',
    'They are rated 4.8 stars.',
    'Buyers give it 4/5.',
    'این محصول ۲۰ درصد تخفیف دارد.',
    'Buyers give it five stars.',
    'It scores 4.5 out of 5.',
    'امتیاز آن ۵ از ۵ است.',
    'A solid ★★★★ product.',
    'It is half price today.',
    'It is rated 4 by buyers.',
  ])('drops a discount or rating the model states: %s', (text) => {
    expect(guardReply(text)).toEqual({ sentences: [], notices: ['see-cards'] });
  });

  it.each(['The offer ends on 2/5/2027.', 'This film is rated 18+.', 'Mix 12/5 parts.'])(
    'keeps a date, an age rating or a fraction that is not a score: %s',
    (text) => {
      expect(guardReply(text).sentences).toEqual([text]);
    },
  );

  it('keeps a plain percentage that is not a discount', () => {
    expect(guardReply('This is 2% milk.').sentences).toEqual(['This is 2% milk.']);
  });

  it('drops the whole reply when a word is split across sentences', () => {
    expect(guardReply('Hello bad\nword.', ['bad word']).sentences).toEqual([]);
  });
});
