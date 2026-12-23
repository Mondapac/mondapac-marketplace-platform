import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from '../proxy.ts';
import { MENU_PATH_HEADER, menuPathOf } from '../src/storefront/mega-menu-path.ts';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('the address a page asks its mega menu for', () => {
  it.each([
    ['/', '/'],
    ['/offers', '/offers'],
    ['/offers/', '/offers'],
    ['/help/delivery', '/help/delivery'],
    ['/sell/terms', '/sell/terms'],
    ['/c/meat', '/c/meat'],
    ['/c/meat/lamb', '/c/lamb'],
    ['/s/green-butcher', '/s/green-butcher'],
    ['/brands/al-noor', '/brands/al-noor'],
    ['/l/ramadan', '/l/ramadan'],
    [`/p/fresh-dates-${ID.toUpperCase()}`, `/p/${ID}`],
    [`/p/${ID}`, `/p/${ID}`],
    ['/account/orders/MP-1', '/account'],
    ['/checkout', '/checkout'],
    ['/checkout/confirmation', '/checkout'],
  ])('%s asks for %s', (pathname, asked) => {
    expect(menuPathOf(pathname)).toBe(asked);
    expect(menuPathOf(asked)).toBe(asked);
  });

  it('asks for an ordinary page where the address is unknown, malformed or holds a token', () => {
    for (const pathname of [
      '/invite/abc123secret',
      '/page-preview/abc',
      '/p/no-id',
      '/c/a/b/c',
      '/c/%2e%2e',
      '/s/a?x=1',
      '/a#b',
      '//evil.example',
      '/\\evil',
      `/${'a'.repeat(400)}`,
      '',
      null,
      undefined,
    ])
      expect(menuPathOf(pathname), String(pathname)).toBe('/other');
  });
});

describe('the internal header of the proxy', () => {
  /** The request headers the page gets (Next.js names the changed ones on the response). */
  const passedOn = async (path: string) => {
    const response = await proxy(
      new NextRequest(`http://shop.example${path}`, {
        headers: { [MENU_PATH_HEADER]: '/from-the-browser' },
      }),
    );
    return {
      value: response.headers.get(`x-middleware-request-${MENU_PATH_HEADER}`),
      names: response.headers.get('x-middleware-override-headers')?.split(',') ?? [],
    };
  };

  it("holds the page's own address, never the browser's value", async () => {
    expect((await passedOn('/c/meat?page=2')).value).toBe('/c/meat');
    expect((await passedOn('/invite/abc123secret')).value).toBe('/other');
  });

  it("is dropped where no page is drawn and on the staff's page preview", async () => {
    for (const path of ['/_next/static/x.js', '/page-preview?token=abc']) {
      const { value, names } = await passedOn(path);
      expect(value, path).toBeNull();
      expect(names, path).not.toContain(MENU_PATH_HEADER);
      expect(names.length, path).toBeGreaterThan(0);
    }
  });
});
