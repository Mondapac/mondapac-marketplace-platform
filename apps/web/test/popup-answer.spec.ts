import { describe, expect, it } from 'vitest';
import { popupOf } from '../src/popup/popup-answer.ts';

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
const answer = (over: Record<string, unknown> = {}) => ({ popup: { ...base, ...over } });

describe('the popup answer', () => {
  it('reads a well-formed popup', () => {
    const popup = popupOf(answer(), null);
    expect(popup).toMatchObject({ id: ID, format: 'modal', href: '/offers', restDays: 7 });
    expect(popup).not.toHaveProperty('eyebrow');
  });

  it('is no popup for no popup or a bad body', () => {
    expect(popupOf({ popup: null }, null)).toBeNull();
    expect(popupOf(null, null)).toBeNull();
    expect(popupOf([], null)).toBeNull();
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
});
