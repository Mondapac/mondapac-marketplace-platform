import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import { photoUrlBuilder } from '../src/storefront/photos.ts';
import {
  MENU_KEEP_MS,
  MENU_MAX_ENTRIES,
  MENU_PAUSE_MS,
  MegaMenuMemory,
  readMegaMenu,
} from '../src/storefront/mega-menu-source.ts';
import { megaMenuOf } from '../src/storefront/mega-menu.ts';
import { LIBRARY_PATH, MEDIA, MENU_BODY, PHOTO, PRODUCT } from './fixtures/mega-menu.ts';

const pictures = (marketId = 'AU', mediaOrigin: string | null = MEDIA) => ({
  mediaOrigin,
  marketId,
  photo: photoUrlBuilder(mediaOrigin, marketId),
});
const itemsOf = (items: unknown[], from = pictures()) =>
  megaMenuOf({ variesByPage: true, menu: { id: 'm', version: 1, items } }, '/', from).menu?.items;
const plain = (href: string, label = 'A') => ({ id: 'a', label, link: { href }, panel: null });

describe('the public answer, checked before it is drawn', () => {
  it('keeps every kind of item with its pictures on the media origin', () => {
    const { menu, varies } = megaMenuOf(MENU_BODY, '/', pictures());
    expect(varies).toBe(false);
    expect(menu?.items.map((item) => item.panel?.kind ?? 'link')).toEqual([
      'columns',
      'tiles',
      'list',
      'link',
    ]);
    const [columns, tiles] = menu!.items.map((item) => item.panel);
    if (columns?.kind !== 'columns' || tiles?.kind !== 'tiles') throw new Error('kinds');
    expect(columns.banner?.picture).toMatchObject({
      src: `${MEDIA}${LIBRARY_PATH}`,
      alt: 'Skewers on a grill',
    });
    expect(tiles.tiles[0]!.picture).toBeNull();
    expect(tiles.tiles[1]!.picture?.src).toBe(
      `${MEDIA}/catalog/public-images/AU/${PRODUCT}/${PHOTO}/thumb`,
    );
  });

  it('drops a link that is neither a site path nor plain https, and says itself what is outside', () => {
    for (const href of ['javascript:alert(1)', '//evil.example', 'http://a.example', '/a b', ''])
      expect(itemsOf([plain(href)]), href).toBeUndefined();
    expect(
      itemsOf([
        { ...plain('https://a.example/x'), link: { href: 'https://a.example/x', external: false } },
      ]),
    ).toMatchObject([{ link: { external: true, newTab: false } }]);
  });

  it('drops a picture of another Market or another address; a banner goes with it, a tile stays', () => {
    const panel = (image: unknown) =>
      itemsOf([
        {
          id: 'a',
          label: 'A',
          link: null,
          panel: { kind: 'tiles', tiles: [{ id: 't', label: 'T', href: '/c/t', image }] },
        },
      ])?.[0]?.panel;
    for (const image of [
      { kind: 'library', path: LIBRARY_PATH.replace('/AU/', '/NZ/'), alt: 'x' },
      { kind: 'library', path: 'https://evil.example/x.jpg', alt: 'x' },
      { kind: 'category', path: '/catalog/../secret', alt: '' },
      { kind: 'category', path: '//evil.example/x', alt: '' },
      { kind: 'product', productId: 'x', imageId: 'y' },
    ])
      expect(panel(image), JSON.stringify(image)).toMatchObject({ tiles: [{ picture: null }] });
    const bar = megaMenuOf(MENU_BODY, '/', pictures('NZ')).menu!.items[0]!.panel;
    expect(bar).toMatchObject({ kind: 'columns', banner: null });
  });

  it('keeps Persian words with their joiners and draws no bar for an answer it cannot read', () => {
    expect(itemsOf([plain('/offers', 'می\u200cخواهم')])?.[0]?.label).toBe('می\u200cخواهم');
    for (const body of [
      null,
      {},
      { variesByPage: false },
      { variesByPage: false, menu: { id: 1 } },
    ])
      expect(megaMenuOf(body, '/x', pictures())).toEqual({ path: '/x', menu: null, varies: true });
  });
});

describe('reading the menu of a page', () => {
  let memory: MegaMenuMemory;
  let asked: string[];
  let now: number;
  let next: ApiRead<unknown>;
  const read = (path: string, language = 'en', marketId = 'AU') =>
    readMegaMenu({
      path,
      language,
      marketId,
      imageOrigin: MEDIA,
      memory,
      read: (route) => {
        asked.push(route);
        return Promise.resolve(next);
      },
      now: () => now,
    });
  beforeEach(() => {
    memory = new MegaMenuMemory();
    asked = [];
    now = 1_000_000;
    next = { kind: 'ok', body: MENU_BODY };
  });

  it('reads once for all pages while none has a choice of its own', async () => {
    expect((await read('/')).menu).not.toBeNull();
    expect(await read('/c/meat')).toMatchObject({ path: '/c/meat', varies: false });
    expect(asked).toEqual(['storefront/mega-menu?path=%2F']);
    now += MENU_KEEP_MS;
    await read('/');
    expect(asked).toHaveLength(2);
  });

  it('while the switch is off, asks nothing for page after page', async () => {
    next = { kind: 'ok', body: { menu: null, variesByPage: false } };
    for (const path of ['/', '/offers', '/c/meat', '/p/x'])
      expect(await read(path)).toEqual({ path, menu: null, varies: false });
    expect(asked).toHaveLength(1);
  });

  it('reads per page, language and Market once pages differ', async () => {
    next = { kind: 'ok', body: { ...MENU_BODY, variesByPage: true } };
    for (const path of ['/', '/offers', '/']) await read(path);
    await read('/', 'fa');
    await read('/', 'en', 'NZ');
    expect(asked).toEqual([
      'storefront/mega-menu?path=%2F',
      'storefront/mega-menu?path=%2Foffers',
      'storefront/mega-menu?path=%2F&language=fa',
      'storefront/mega-menu?path=%2F',
    ]);
  });

  it('never asks on checkout, whose next page asks again', async () => {
    expect(await read('/checkout')).toEqual({ path: '/checkout', menu: null, varies: true });
    expect(asked).toEqual([]);
  });

  it('after a fault draws no bar and leaves the API alone for a moment', async () => {
    next = { kind: 'failed', status: 503 };
    expect(await read('/')).toEqual({ path: '/', menu: null, varies: true });
    await read('/offers');
    expect(asked).toHaveLength(1);
    next = { kind: 'ok', body: MENU_BODY };
    now += MENU_PAUSE_MS;
    expect((await read('/')).menu).not.toBeNull();
  });

  it("a buyer's own refusal does not hide the menu of the others", async () => {
    next = { kind: 'failed', status: 429 };
    await read('/');
    next = { kind: 'ok', body: MENU_BODY };
    expect((await read('/')).menu).not.toBeNull();
  });

  it('holds a limited number of answers', async () => {
    next = { kind: 'ok', body: { ...MENU_BODY, variesByPage: true } };
    for (let i = 0; i < MENU_MAX_ENTRIES + 20; i += 1) await read(`/s/store-${i}`);
    expect(memory.size).toBe(MENU_MAX_ENTRIES);
  });
});
