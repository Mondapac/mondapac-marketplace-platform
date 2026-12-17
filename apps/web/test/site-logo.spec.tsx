// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Logo } from '../src/shell/logo.tsx';
import { NO_SITE_LOGO, siteLogoOf } from '../src/storefront/site-logo.ts';
import { shellFrom } from '../src/storefront/shell-source.ts';

afterEach(cleanup);

const ORIGIN = 'https://api.example.test';
const ID = '11111111-1111-4111-8111-111111111111';
const MARK_ID = '22222222-2222-4222-8222-222222222222';
const sizes = (id: string, a: string, b: string) => {
  const of = (size: string) => ({
    png: `/storefront/site-logo-images/AU/${id}/${size}`,
    webp: `/storefront/site-logo-images/AU/${id}/${size}.webp`,
    avif: `/storefront/site-logo-images/AU/${id}/${size}.avif`,
  });
  return { [a]: of(a), [b]: of(b) };
};
const wide = (id = ID) => ({ imageId: id, width: 400, height: 80, sizes: sizes(id, 'h40', 'h80') });
const mark = { imageId: MARK_ID, width: 64, height: 64, sizes: sizes(MARK_ID, 'm32', 'm64') };
const answer = (logo: Record<string, unknown>) => ({
  logo: { main: null, mark: null, footer: null, footerEnabled: false, altText: null, ...logo },
});

describe('siteLogoOf', () => {
  it('builds the pictures on the media origin', () => {
    const logo = siteLogoOf(answer({ main: wide(), mark, altText: ' Mondapac ' }), ORIGIN);
    expect(logo.main?.src).toBe(`${ORIGIN}/storefront/site-logo-images/AU/${ID}/h40`);
    expect(logo.main?.srcSet).toContain('/h80 2x');
    expect(logo.main?.sources.map((s) => s.type)).toEqual(['image/avif', 'image/webp']);
    expect(logo.mark?.width).toBe(64);
    expect(logo.footer).toBeNull();
    expect(logo.altText).toBe('Mondapac');
  });

  it('gives no logo without a media origin, a main logo or a well formed answer', () => {
    expect(siteLogoOf(answer({ main: wide() }), null)).toBe(NO_SITE_LOGO);
    expect(siteLogoOf(answer({ mark }), ORIGIN)).toBe(NO_SITE_LOGO);
    expect(siteLogoOf(null, ORIGIN)).toBe(NO_SITE_LOGO);
    expect(siteLogoOf({ logo: 'x' }, ORIGIN)).toBe(NO_SITE_LOGO);
  });

  it('refuses a picture whose paths are not exactly its own sizes', () => {
    const bad = wide();
    bad.sizes.h40!.png = '/storefront/site-logo-images/AU/33333333-3333-4333-8333-333333333333/h40';
    expect(siteLogoOf(answer({ main: bad }), ORIGIN)).toBe(NO_SITE_LOGO);
    const other = wide();
    other.sizes.h80!.webp = 'https://evil.example/x.webp';
    expect(siteLogoOf(answer({ main: other }), ORIGIN)).toBe(NO_SITE_LOGO);
    // a bad mark alone is dropped
    const dropped = siteLogoOf(answer({ main: wide(), mark: { ...mark, width: 'x' } }), ORIGIN);
    expect(dropped.main).not.toBeNull();
    expect(dropped.mark).toBeNull();
  });

  it('drops an alt text that is too long', () => {
    expect(
      siteLogoOf(answer({ main: wide(), altText: 'a'.repeat(126) }), ORIGIN).altText,
    ).toBeNull();
  });
});

describe('shellFrom', () => {
  it('carries the logo only when the appearance read is ok', () => {
    const ok = { kind: 'ok', body: answer({ main: wide() }) } as const;
    const base = { tree: { kind: 'failed' }, navigation: { kind: 'failed' } } as const;
    expect(shellFrom({ ...base, appearance: ok }, undefined, ORIGIN).logo?.main).not.toBeNull();
    expect(shellFrom({ ...base, appearance: { kind: 'failed' } }).logo).toBeUndefined();
    expect(shellFrom(base).logo).toBeUndefined();
  });
});

describe('Logo', () => {
  it('shows the built-in icon and the store name without a logo', () => {
    render(<Logo name="Mondapac" href="/" />);
    expect(screen.getByText('Mondapac')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });

  it('shows the main logo and the mark in the header, with the description as alt', () => {
    const logo = siteLogoOf(answer({ main: wide(), mark, altText: 'Mondapac halal' }), ORIGIN);
    render(<Logo name="Mondapac" href="/" logo={logo} place="header" />);
    const imgs = screen.getAllByAltText('Mondapac halal');
    expect(imgs.length).toBe(2);
    expect(imgs[0]!.className).toContain('logo-wide');
    expect(imgs[1]!.className).toContain('logo-mark');
    expect(document.querySelectorAll('source').length).toBe(4);
  });

  it('uses the store name as alt and the footer logo in the footer', () => {
    const footer = wide('44444444-4444-4444-8444-444444444444');
    const logo = siteLogoOf(answer({ main: wide(), mark, footer }), ORIGIN);
    render(<Logo name="Mondapac" logo={logo} place="footer" />);
    const img = screen.getByAltText('Mondapac');
    expect(img.getAttribute('src')).toContain('44444444-4444-4444-8444-444444444444');
    expect(document.querySelectorAll('img').length).toBe(1);
  });
});
