import { createTranslator } from 'next-intl';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import { popupAnswerOf } from '../src/popup/popup-answer.ts';
import { wordOfferIn } from '../src/popup/popup-offer-words.ts';

// The popup in the language of the page (popup upgrade PR 4.3): what the site asks the API for, how
// an offer is worded in another language, and the language of the admin's preview.

const site = vi.hoisted(() => ({
  locale: 'en',
  paths: new Array<string>(),
  body: {},
  headers: new Headers(),
  published: ['en', 'fa'],
  profile: null as string | null,
}));
const FA = 'fa-u-ca-gregory-nu-latn';
/** A Persian catalogue of the words a popup needs; the rest is the English one. */
const fa = {
  ...en,
  popup: {
    ...en.popup,
    'offer-from': 'از {price}',
    'offer-was': 'قبلاً {price}',
    'offer-percent': '{percent} تخفیف',
    'offer-fixed': '{amount} تخفیف',
    'offer-min': 'حداقل خرید {amount}',
    'offer-ends': 'تا {date}',
  },
};
const words = (locale: string, messages = locale === 'en' ? en : fa) =>
  createTranslator({ locale, messages, namespace: 'popup' }) as unknown as Parameters<
    typeof wordOfferIn
  >[1];

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(site.headers) }));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve(site.locale),
  getTranslations: () => Promise.resolve(words(site.locale)),
  getRequestConfig: (read: unknown) => read,
}));
vi.mock('../src/storefront/api.ts', async (original) => ({
  ...(await original<object>()),
  apiGet: (path: string) => {
    site.paths.push(path);
    return Promise.resolve({ kind: 'ok', body: site.body });
  },
  // The proxy asks for the Deliver to map's token; this preview has no map.
  apiGetWith: () => Promise.resolve({ kind: 'failed' }),
}));
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<object>()),
  storefrontApiConfig: () => ({ imageOrigin: null }),
}));
vi.mock('../src/i18n/catalogue-source.ts', async (original) => ({
  ...(await original<object>()),
  readPublishedLocales: () => Promise.resolve(site.published),
}));
vi.mock('../src/i18n/profile-locale.ts', () => ({
  readProfileLocale: () => Promise.resolve(site.profile),
}));
vi.mock('../src/i18n/messages.ts', () => ({
  loadMessages: (locale: string) => Promise.resolve({ locale }),
  previewMessages: (messages: unknown) => messages,
}));
vi.mock('../src/i18n/preview-source.ts', async (original) => ({
  ...(await original<object>()),
  readPreview: () => Promise.resolve(null),
}));

const offer = {
  kind: 'reward',
  reward: { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } },
  cap: null,
  minSpend: { amount: '3500', currency: 'AUD' },
  audience: 'first-order',
  returningMinDays: null,
  oncePerCustomer: true,
  limitedAreas: false,
  limitedItems: false,
  productName: null,
  endsAt: '2026-12-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
};
const popup = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  versionNo: 2,
  format: 'modal',
  eyebrow: null,
  headline: 'ارسال رایگان',
  body: null,
  ctaLabel: 'Shop now',
  href: '/offers',
  dismissLabel: null,
  image: null,
  trigger: 'delay',
  delaySeconds: 8,
  restDays: 7,
  maxViews: 3,
  offerText: '$10 off',
  terms: 'First order only · Min. spend $35 · Ends 31 Dec 2026.',
  offer,
};
/** Without the direction marks and the space the runtime puts in an amount of a right-to-left page. */
const plain = (text: string) => text.replaceAll(/[\u200e\u2066-\u2069]|(?<=\$)\u00a0/gu, '');
const worded = (raw: unknown) => {
  const text = wordOfferIn(FA, words(FA))(raw);
  return text === null ? null : [plain(text.offerText), plain(text.terms)];
};

beforeEach(() => {
  site.locale = 'en';
  site.paths.length = 0;
  site.body = { popups: [popup], globalRestDays: 2, holdWithCart: false };
  site.headers = new Headers();
  site.published = ['en', 'fa'];
  site.profile = null;
});

describe('the popup of a page', () => {
  it('is asked for in the language of the page, and in English without one', async () => {
    const { loadPopups } = await import('../src/popup/popup-source.ts');
    const english = await loadPopups('/', 'desktop', null);
    site.locale = FA;
    const persian = await loadPopups('/', 'desktop', null);
    // A tag the API does not take is English, never a refused read.
    site.locale = 'zh-Hant';
    await loadPopups('/', 'desktop', null);
    expect(site.paths).toEqual([
      'storefront/popup?page=home&device=desktop',
      'storefront/popup?page=home&device=desktop&language=fa',
      'storefront/popup?page=home&device=desktop',
    ]);
    expect(english.popups[0]).toMatchObject({ offerText: popup.offerText, terms: popup.terms });
    expect(plain(persian.popups[0]!.offerText!)).toBe('A$10 تخفیف');
    // Untranslated words of the site stay English; no condition is ever left out, and the last
    // day is the 31st (it ends at midnight in Brisbane).
    expect(plain(persian.popups[0]!.terms!)).toMatch(
      /^First order only · حداقل خرید A\$35 · تا .*\b31\b.*2026.*\.$/u,
    );
  });

  it('asks for the popups of the delivery area in the same language', async () => {
    const { loadPopups } = await import('../src/popup/popup-source.ts');
    site.locale = FA;
    // One body for every read: it says an area matters, and names the area.
    site.body = { ...site.body, byArea: true, area: 'greater-brisbane' };
    const persian = await loadPopups('/', 'desktop', '4031');
    expect(site.paths).toEqual([
      'storefront/popup?page=home&device=desktop&language=fa',
      'shipping/delivery-area?postcode=4031',
      'storefront/popup?page=home&device=desktop&language=fa&area=greater-brisbane',
    ]);
    expect(persian.popups[0]?.offerText).not.toBe(popup.offerText);
  });

  it.each([
    ['headline', 60],
    ['ctaLabel', 24],
    ['dismissLabel', 24],
    ['eyebrow', 40],
    ['body', 160],
  ])('takes a %s twice as long as the English limit, and nothing longer', (part, max) => {
    const read = (text: string) =>
      popupAnswerOf({ popups: [{ ...popup, [part]: text }] }, null).popups;
    expect(read('ا'.repeat(max * 2))).toHaveLength(1);
    expect(read('ا'.repeat(max * 2 + 1))).toHaveLength(0);
  });

  it('takes a picture description twice as long as the English limit, and nothing longer', () => {
    const read = (alt: string) =>
      popupAnswerOf(
        { popups: [{ ...popup, image: { key: 'fruits', alt, decorative: false } }] },
        null,
      ).popups;
    expect(read('ا'.repeat(320))).toHaveLength(1);
    expect(read('ا'.repeat(321))).toHaveLength(0);
  });
});

describe('a picture-only popup', () => {
  it('has its description and the terms of its offer in the language of the page', () => {
    const key = '0190a000-0000-7000-8000-0000000000b1';
    const raw = {
      ...popup,
      layout: 'picture',
      headline: null,
      ctaLabel: null,
      picture: {
        key,
        popupUrl: `/storefront/slide-images/AU/${key}/popup`,
        popupSmallUrl: `/storefront/slide-images/AU/${key}/popup-small`,
        width: 1200,
        height: 900,
        // Longer than the English may be (250), within what a translation may take.
        description: 'ا'.repeat(400),
      },
    };
    const read = popupAnswerOf({ popups: [raw] }, 'https://m.example', wordOfferIn(FA, words(FA)));
    expect(read.popups).toHaveLength(1);
    expect(read.popups[0]?.design?.alt).toHaveLength(400);
    expect(plain(read.popups[0]!.terms!)).toContain('حداقل خرید A$35');
  });
});

describe('the words of an offer in another language', () => {
  it('states every condition the API states, in a language without a translation yet', () => {
    const text = wordOfferIn('de', words('de', en));
    expect(
      text({
        ...offer,
        reward: { kind: 'percent', bps: 1250 },
        audience: 'returning',
        returningMinDays: 60,
        cap: { amount: '2000', currency: 'AUD' },
        limitedItems: true,
        limitedAreas: true,
        endsAt: null,
      })?.terms.replaceAll(/\s/gu, ' '),
    ).toBe(
      'For customers with no order in 60 days · Min. spend A$35 · Up to A$20 off · ' +
        'Selected products only · Selected delivery areas only · One per customer.',
    );
    expect(
      text({ ...offer, minSpend: null, audience: 'everyone', oncePerCustomer: false, endsAt: null })
        ?.terms,
    ).toBe('Full terms apply.');
  });

  it('names the product and the price before of a special', () => {
    const special = {
      kind: 'price',
      price: { amount: '450', currency: 'AUD' },
      was: { amount: '600', currency: 'AUD' },
      from: true,
      taxInclusive: true,
      productName: 'Fresh dates',
      endsAt: null,
      timeZone: 'Australia/Brisbane',
    };
    expect(worded(special)).toEqual(['از A$4.50', 'Fresh dates · قبلاً A$6.']);
    // The English text says "Tax not included", or names a product this answer does not.
    expect(worded({ ...special, taxInclusive: false })).toBeNull();
    expect(worded({ ...special, productName: null })).toBeNull();
  });

  it('keeps the English text for facts it cannot read', () => {
    for (const bad of [undefined, null, {}, { ...offer, minSpend: '35' }]) {
      expect(worded(bad)).toBeNull();
    }
  });
});

describe('the language of the popup preview', () => {
  const HEADER = 'x-mp-popup-language';
  const passedOn = async (path: string) => {
    const { proxy } = await import('../proxy.ts');
    const answer = await proxy(
      new NextRequest(`http://shop.example${path}`, { headers: { [HEADER]: 'ar' } }),
    );
    return {
      value: answer.headers.get(`x-middleware-request-${HEADER}`),
      names: answer.headers.get('x-middleware-override-headers')?.split(',') ?? [],
    };
  };

  it('is the one of the address, and never a value the browser sent', async () => {
    expect((await passedOn('/popup-preview?token=x&language=fa')).value).toBe('fa');
    for (const path of ['/popup-preview?token=x', '/popup-preview?language=fa-IR']) {
      expect((await passedOn(path)).value, path).toBe('en');
    }
    for (const path of ['/', '/page-preview?language=fa', '/_next/static/x.js']) {
      const { value, names } = await passedOn(path);
      expect(value, path).toBeNull();
      expect(names, path).not.toContain(HEADER);
      expect(names.length, path).toBeGreaterThan(0);
    }
  });

  it('draws the site in it when it is Published, whatever the language of the profile', async () => {
    const config = (await import('../src/i18n/request.ts')).default as unknown as () => Promise<{
      messages: { locale: string };
    }>;
    const drawn = async () => (await config()).messages.locale;
    site.profile = 'fa';
    expect(await drawn()).toBe('fa');
    site.headers = new Headers({ [HEADER]: 'en' });
    expect(await drawn()).toBe('en');
    site.profile = null;
    site.headers = new Headers({ [HEADER]: 'fa' });
    expect(await drawn()).toBe('fa');
    site.published = ['en'];
    expect(await drawn()).toBe('en');
  });
});
