import { money, Temporal } from '@mondapac/shared-kernel';
import type { Problems } from './fields';
import { offerStateAt, type SiteOffer, type SiteOfferAnswer } from './slider-offers';
import { publicSliderOf } from './slider-public';
import {
  EMPTY_SLIDER,
  missingForSliderPublish,
  parseSlider,
  slideOfferKey,
  sliderOffers,
  slideStatuses,
  tooManyLive,
  type SliderDocument,
} from './sliders';

// Slider PR 1.5: a slide that starts and ends with an offer (design v5, section 8).

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const NOW = Temporal.Instant.from('2026-12-23T00:00:00Z');
const PRODUCT = uuid(0xa1);
const PROMOTION = uuid(0xb1);
const special = { kind: 'product-special', productId: PRODUCT } as const;
const promotion = { kind: 'promotion', id: PROMOTION } as const;

const slide = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: `Slide ${n}`,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
  ...over,
});
const offerWhen = (offer: unknown, showLine = true) => ({ kind: 'offer', offer, showLine });
const parse = (raw: unknown): SliderDocument => {
  const problems: Problems = [];
  const parsed = parseSlider(problems, '', raw);
  expect(problems).toEqual([]);
  return parsed!;
};
const problemsOf = (raw: unknown) => {
  const problems: Problems = [];
  expect(parseSlider(problems, 'document', raw)).toBeNull();
  return problems.map(({ path, code }) => `${path}: ${code}`);
};

const open = (over: Partial<SiteOffer> = {}): SiteOfferAnswer => ({
  status: 'found',
  offer: {
    standing: 'open',
    heldBy: null,
    startsAt: null,
    endsAt: null,
    timeZone: 'Australia/Brisbane',
    line: null,
    label: 'Summer dates',
    ...over,
  },
});

describe('an offer slide in the document', () => {
  it('reads the three kinds of offer and keeps the line switch', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [
        slide(1, { when: offerWhen(special) }),
        slide(2, { when: offerWhen(promotion, false) }),
        slide(3, { when: offerWhen({ kind: 'first-order' }) }),
      ],
    });
    expect(document.slides.map((one) => one.when)).toEqual([
      { kind: 'offer', offer: special, showLine: true },
      { kind: 'offer', offer: promotion, showLine: false },
      { kind: 'offer', offer: { kind: 'first-order' }, showLine: true },
    ]);
    expect(sliderOffers(document).map(slideOfferKey)).toEqual([
      `product-special:${PRODUCT}`,
      `promotion:${PROMOTION}`,
      'first-order',
    ]);
  });

  it('refuses dates, an unknown kind, a bad id and a missing switch', () => {
    expect(
      problemsOf({
        ...EMPTY_SLIDER,
        slides: [
          slide(1, { when: { ...offerWhen(special), endsAt: NOW.toString() } }),
          slide(2, { when: offerWhen({ kind: 'seller-promotion', id: PROMOTION }) }),
          slide(3, { when: offerWhen({ kind: 'promotion', id: 'x' }) }),
          slide(4, { when: { kind: 'offer', offer: special } }),
        ],
      }),
    ).toEqual([
      'document.slides[0].when.endsAt: unknown-field',
      'document.slides[1].when.offer.kind: enum',
      'document.slides[2].when.offer.id: format',
      'document.slides[3].when.showLine: required',
    ]);
  });

  it('never makes an offer slide the fallback (Mohammad, PR 1.5)', () => {
    expect(
      problemsOf({
        ...EMPTY_SLIDER,
        fallbackSlideId: uuid(1),
        slides: [slide(1, { when: offerWhen(special) })],
      }),
    ).toEqual(['document.fallbackSlideId: offer']);
  });

  it('asks a product price line to open that product', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [
        slide(1, { when: offerWhen(special) }),
        slide(2, { when: offerWhen(special), target: { kind: 'product', id: uuid(0xa2) } }),
        slide(3, { when: offerWhen(special), target: { kind: 'product', id: PRODUCT } }),
        slide(4, { when: offerWhen(special, false) }),
        slide(5, { when: offerWhen(promotion) }),
      ],
    });
    expect(missingForSliderPublish(document)).toEqual([
      { path: 'slides[0].target', code: 'offer-product' },
      { path: 'slides[1].target', code: 'offer-product' },
    ]);
  });
});

describe('what an offer does now', () => {
  const later = NOW.add({ hours: 5 });
  const earlier = NOW.subtract({ hours: 5 });

  it('follows the owner, and compares the window with the clock', () => {
    expect(offerStateAt(undefined, NOW)).toBe('unknown');
    expect(offerStateAt({ status: 'unavailable' }, NOW)).toBe('unknown');
    expect(offerStateAt({ status: 'missing' }, NOW)).toBe('ended');
    expect(offerStateAt(open(), NOW)).toBe('live');
    expect(offerStateAt(open({ startsAt: later }), NOW)).toBe('scheduled');
    expect(offerStateAt(open({ endsAt: NOW }), NOW)).toBe('ended');
    expect(offerStateAt(open({ standing: 'waiting' }), NOW)).toBe('waiting');
    expect(offerStateAt(open({ standing: 'ended' }), NOW)).toBe('ended');
  });

  it('puts an end that has passed before a hold', () => {
    const held = open({ standing: 'held', heldBy: 'tax-ruling' });
    expect(offerStateAt(held, NOW)).toBe('held');
    const over = open({ standing: 'held', heldBy: 'tax-ruling', endsAt: earlier });
    expect(offerStateAt(over, NOW)).toBe('ended');
  });

  it('gives the slide its status and counts it live from now', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [
        slide(1, { when: offerWhen(special) }),
        slide(2, { when: offerWhen(promotion) }),
        slide(3, { when: offerWhen({ kind: 'first-order' }) }),
        slide(4),
      ],
    });
    const statuses = slideStatuses(
      document,
      new Set(),
      new Map(),
      NOW,
      new Map([
        [`product-special:${PRODUCT}`, 'waiting'],
        [`promotion:${PROMOTION}`, 'held'],
      ]),
    );
    expect([...statuses.values()]).toEqual(['offer-waiting', 'offer-held', 'unknown', 'live']);
    expect(tooManyLive(document, new Set(), NOW)).toBe(false);
  });
});

describe('the offer line a buyer gets', () => {
  const facts = {
    publishedInfoPages: new Set<string>(),
    liveLandingPages: new Map(),
    categories: new Map(),
    products: new Map([[PRODUCT, { name: 'Medjool dates', categoryId: null, imageId: null }]]),
    sellerSlugs: new Map(),
    brandSlugs: new Map(),
  } as never;
  const currency = 'AUD';

  it('is written from the owner facts, and only when the slide shows it', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [
        slide(1, { when: offerWhen(promotion) }),
        slide(2, { when: offerWhen({ kind: 'first-order' }, false) }),
      ],
    });
    const ends = NOW.add({ hours: 24 * 8 });
    const shown = publicSliderOf(uuid(9), document, {
      off: new Set(),
      facts,
      language: null,
      now: NOW,
      offers: new Map([
        [
          `promotion:${PROMOTION}`,
          open({
            endsAt: ends,
            line: {
              kind: 'reward',
              reward: { kind: 'percent', bps: 1500 },
              cap: money(2000n, currency),
              minSpend: null,
              audience: 'returning',
              returningMinDays: 60,
              oncePerCustomer: true,
              limitedAreas: false,
              limitedItems: true,
            },
          }),
        ],
        ['first-order', open({ line: null })],
      ]),
    });
    expect(shown?.slides.map((one) => one.offer)).toEqual([
      {
        kind: 'reward',
        reward: { kind: 'percent', bps: 1500 },
        cap: { amount: '2000', currency },
        minSpend: null,
        audience: 'returning',
        returningMinDays: 60,
        oncePerCustomer: true,
        limitedAreas: false,
        limitedItems: true,
        endsAt: ends.toString(),
        timeZone: 'Australia/Brisbane',
      },
      null,
    ]);
    // Never the label, a code or the offer's id.
    expect(JSON.stringify(shown)).not.toContain('Summer dates');
    expect(JSON.stringify(shown)).not.toContain(PROMOTION);
  });

  it('hides a slide whose offer is not live, or whose owner did not answer', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [
        slide(1, { when: offerWhen(promotion) }),
        slide(2, { when: offerWhen(special, false) }),
        slide(3, { when: offerWhen({ kind: 'first-order' }) }),
      ],
    });
    const state = (offers: ReadonlyMap<string, SiteOfferAnswer>) =>
      publicSliderOf(uuid(9), document, {
        off: new Set(),
        facts,
        language: null,
        now: NOW,
        offers,
      });
    expect(state(new Map())).toBeNull();
    expect(
      state(
        new Map([
          [`promotion:${PROMOTION}`, open({ standing: 'held', heldBy: 'tax-ruling' })],
          [`product-special:${PRODUCT}`, open({ startsAt: NOW.add({ hours: 1 }) })],
          ['first-order', open({ endsAt: NOW })],
        ]),
      ),
    ).toBeNull();
    expect(
      state(new Map([[`product-special:${PRODUCT}`, open()]]))?.slides.map((one) => one.id),
    ).toEqual([uuid(2)]);
  });

  it('writes a price line with "From" and the was price as the owner gives them', () => {
    const document = parse({
      ...EMPTY_SLIDER,
      slides: [slide(1, { when: offerWhen(special), target: { kind: 'product', id: PRODUCT } })],
    });
    const shown = publicSliderOf(uuid(9), document, {
      off: new Set(),
      facts,
      language: null,
      now: NOW,
      offers: new Map([
        [
          `product-special:${PRODUCT}`,
          open({
            line: {
              kind: 'price',
              price: money(1200n, currency),
              was: money(1500n, currency),
              from: true,
              taxInclusive: true,
            },
          }),
        ],
      ]),
    });
    expect(shown?.slides[0]?.offer).toMatchObject({
      kind: 'price',
      price: { amount: '1200', currency },
      was: { amount: '1500', currency },
      from: true,
    });
  });
});
