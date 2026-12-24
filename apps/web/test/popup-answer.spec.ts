import { describe, expect, it } from 'vitest';
import { popupAnswerOf, popupOf, popupsOf, type PopupCard } from '../src/popup/popup-answer.ts';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const base = {
  id: ID,
  versionNo: 2,
  format: 'modal',
  eyebrow: null,
  headline: 'Free delivery this weekend',
  body: null,
  ctaLabel: 'Shop now',
  href: '/offers',
  dismissLabel: null,
  image: null,
  trigger: 'delay',
  delaySeconds: 8,
  restDays: 7,
  maxViews: 3,
};
const answer = (over: Record<string, unknown> = {}) => ({ ...base, ...over });

/** The popup as a card, for its own fields. */
const cardOf = (raw: unknown, media: string | null) => popupOf(raw, media) as PopupCard | null;

describe('the popup answer', () => {
  it('reads a well-formed popup', () => {
    const popup = popupOf(answer(), null);
    expect(popup).toMatchObject({ id: ID, format: 'modal', href: '/offers', restDays: 7 });
    expect(popup).not.toHaveProperty('eyebrow');
  });

  it('is no popup for a bad body', () => {
    expect(popupOf(null, null)).toBeNull();
    expect(popupOf([], null)).toBeNull();
    expect(popupsOf({ popup: null }, null)).toEqual([]);
    expect(popupsOf({ popups: [] }, null)).toEqual([]);
    expect(popupsOf(null, null)).toEqual([]);
    expect(popupsOf({ popups: 'x' }, null)).toEqual([]);
  });

  it("reads the Market's rules, each falling back to its default when it is not valid", () => {
    const rules = (over: object) => {
      const { globalRestDays, holdWithCart } = popupAnswerOf({ popups: [], ...over }, null);
      return [globalRestDays, holdWithCart];
    };
    expect(rules({ globalRestDays: 0, holdWithCart: true })).toEqual([0, true]);
    expect(rules({ globalRestDays: 30, holdWithCart: false })).toEqual([30, false]);
    for (const bad of [undefined, null, '5', 1.5, -1, 31]) {
      expect(rules({ globalRestDays: bad, holdWithCart: 'true' })).toEqual([2, false]);
    }
    expect(popupAnswerOf(null, null)).toEqual({
      popups: [],
      globalRestDays: 2,
      holdWithCart: false,
    });
  });

  it('reads up to three ranked popups, drops a bad one alone and a repeated id', () => {
    const id = (n: number) => `0f8fad5b-d9cb-469f-a165-7086772895${String(n).padStart(2, '0')}`;
    const list = popupsOf(
      {
        popups: [
          answer({ id: id(1) }),
          answer({ id: id(2), headline: '<b>bad</b>' }),
          answer({ id: id(1) }),
          answer({ id: id(3) }),
          answer({ id: id(4) }),
        ],
      },
      null,
    );
    // The fifth is past the limit of three; the second fails a check; the third repeats the first.
    expect(list.map((p) => p.id)).toEqual([id(1)]);
    expect(
      popupsOf({ popups: [answer({ id: id(1) }), answer({ id: id(3) })] }, null).map((p) => p.id),
    ).toEqual([id(1), id(3)]);
  });

  it('reads the single popup of an older API answer', () => {
    expect(popupsOf({ popup: answer() }, null).map((p) => p.id)).toEqual([ID]);
  });

  it('reads the offer and its terms together, and drops one without the other', () => {
    const offered = popupOf(
      answer({ offerText: '$10 off', terms: 'First order only · Min. spend $35.' }),
      null,
    );
    expect(offered).toMatchObject({
      offerText: '$10 off',
      terms: 'First order only · Min. spend $35.',
    });
    expect(popupOf(answer({ offerText: null, terms: null }), null)).not.toHaveProperty('terms');
    expect(popupOf(answer({ offerText: '$10 off', terms: null }), null)).toBeNull();
    expect(popupOf(answer({ offerText: null, terms: 'Ends soon.' }), null)).toBeNull();
    expect(popupOf(answer({ offerText: '$10 off', terms: '<i>x</i>' }), null)).toBeNull();
    expect(popupOf(answer({ offerText: 'x'.repeat(41), terms: 'Fine.' }), null)).toBeNull();
  });

  it.each([
    ['markup in a text', { headline: '<b>Hi</b>' }],
    ['a link in a text', { body: 'see https://evil.example' }],
    ['a full URL as the button path', { href: 'https://evil.example/' }],
    ['a protocol-relative path', { href: '//evil.example' }],
    ['a path outside the allow-list', { href: '/account' }],
    ['an unknown format', { format: 'fullscreen' }],
    ['an unknown trigger', { trigger: 'always' }],
    ['a delay over 60 seconds', { delaySeconds: 61 }],
    ['a rest of 0 days', { restDays: 0 }],
    ['more than 10 views', { maxViews: 11 }],
    ['a bad id', { id: 'x' }],
  ])('drops a popup with %s', (_name, over) => {
    expect(popupOf(answer(over), null)).toBeNull();
  });

  it('reads where a top bar stands; anything else is the middle, and a modal has no choice', () => {
    const alignmentOf = (patch: object) => cardOf({ ...base, ...patch }, null)?.alignment;
    expect(alignmentOf({ format: 'top-bar', alignment: 'start' })).toBe('start');
    expect(alignmentOf({ format: 'top-bar', alignment: 'center' })).toBeUndefined();
    expect(alignmentOf({ format: 'top-bar' })).toBeUndefined();
    expect(alignmentOf({ format: 'modal', alignment: 'start' })).toBeUndefined();
    expect(popupOf({ ...base, format: 'top-bar', alignment: 'left' }, null)).not.toBeNull();
  });

  it('keeps "never again" (rest null) and refuses an image off the media origin', () => {
    expect(popupOf(answer({ restDays: null }), null)).toMatchObject({ restDays: null });
    const image = {
      key: ID,
      alt: 'Dates',
      decorative: false,
      desktopUrl: `/storefront/slide-images/AU/${ID}/desktop`,
    };
    expect(popupOf(answer({ image }), 'https://media.example')).toMatchObject({
      image: {
        src: `https://media.example/storefront/slide-images/AU/${ID}/desktop`,
        alt: 'Dates',
        set: {
          sizes: '(max-width: 699.98px) 100vw, 480px',
          sources: [{ type: 'image/avif' }, { type: 'image/webp' }],
        },
      },
    });
    expect(popupOf(answer({ image }), null)).toBeNull();
    expect(popupOf(answer({ image: { ...image, alt: '' } }), 'https://media.example')).toBeNull();
  });

  it('reads a phone picture with the same checks and description, ready-made or uploaded', () => {
    const media = 'https://media.example';
    const main = { key: 'fruits', alt: 'Fruit', decorative: false };
    const phoneOf = (phone: unknown) => cardOf(answer({ image: { ...main, phone } }), media);
    const desktopUrl = `/storefront/slide-images/AU/${ID}/desktop`;
    expect(phoneOf({ key: ID, desktopUrl })?.image).toMatchObject({
      src: '/placeholders/fruits.jpg',
      phone: { src: `${media}${desktopUrl}`, alt: 'Fruit', set: { sources: [{}, {}] } },
    });
    expect(phoneOf({ key: 'apple' })?.image?.phone).toEqual({
      src: '/placeholders/apple.jpg',
      alt: 'Fruit',
    });
    expect(phoneOf(undefined)?.image).not.toHaveProperty('phone');
    for (const bad of [
      'apple',
      { key: 'nothing' },
      { key: ID, desktopUrl: `https://evil.example/${ID}/desktop` },
    ]) {
      expect(phoneOf(bad)).toBeNull();
    }
  });
});

describe('a picture-only popup', () => {
  const MEDIA = 'https://media.example';
  const TALL = '1f8fad5b-d9cb-469f-a165-70867728950e';
  const path = (id: string, size: string) => `/storefront/slide-images/AU/${id}/${size}`;
  const picture = {
    key: ID,
    popupUrl: path(ID, 'popup'),
    popupSmallUrl: path(ID, 'popup-small'),
    width: 1200,
    height: 900,
    description: 'Eid Mubarak from Mondapac',
  };
  const phone = {
    key: TALL,
    mobileUrl: path(TALL, 'mobile'),
    mobileSmallUrl: path(TALL, 'mobile-small'),
  };
  const poster = (over: object = {}, drawn: object = {}) =>
    popupOf(
      answer({
        layout: 'picture',
        headline: null,
        ctaLabel: null,
        picture: { ...picture, ...drawn },
        ...over,
      }),
      MEDIA,
    );

  it('reads its picture in every size and format, its words and its page', () => {
    const popup = poster({}, { phone });
    expect(popup).toMatchObject({
      href: '/offers',
      design: {
        src: `${MEDIA}${path(ID, 'popup')}`,
        alt: 'Eid Mubarak from Mondapac',
        set: {
          srcSet: `${MEDIA}${path(ID, 'popup-small')} 600w, ${MEDIA}${path(ID, 'popup')} 1200w`,
          sources: [{ type: 'image/avif' }, { type: 'image/webp' }],
        },
        phone: { src: `${MEDIA}${path(TALL, 'mobile')}`, alt: 'Eid Mubarak from Mondapac' },
      },
    });
    expect(popup?.design?.ratio).toBeCloseTo(4 / 3);
    expect(popup).not.toHaveProperty('headline');
  });

  it('names the real widths of a picture smaller than the largest size', () => {
    const small = poster({}, { width: 800, height: 800 })?.design?.set.srcSet;
    expect(small).toMatch(/popup-small 600w, .*popup 800w$/u);
  });

  it('may have no link', () => {
    expect(poster({ href: null })).not.toBeNull();
    expect(poster({ href: null })).not.toHaveProperty('href');
  });

  it.each([
    ["another picture's path", {}, { popupUrl: path(TALL, 'popup') }],
    ['another size', {}, { popupUrl: path(ID, 'desktop') }],
    ['another address', {}, { popupUrl: `https://evil.example${path(ID, 'popup')}` }],
    ['no picture', { picture: null }, {}],
    ['no words', {}, { description: '' }],
    ['a banner shape', {}, { height: 450 }],
    ['a size that is no number', {}, { width: '1200' }],
    ['a bad phone picture', {}, { phone: { ...phone, mobileUrl: path(ID, 'mobile') } }],
    ['a page off the list', { href: '/account' }, {}],
    ['a top bar', { format: 'top-bar' }, {}],
    ['a layout this site does not know', { layout: 'video' }, {}],
  ])('is dropped whole with %s', (_what, over, drawn) => {
    expect(poster(over, drawn)).toBeNull();
  });
});
