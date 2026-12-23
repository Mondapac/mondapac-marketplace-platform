import { describe, expect, it } from 'vitest';
import {
  addressCode,
  byIds,
  cleaned,
  customTarget,
  freshId,
  linkCount,
  mapProblems,
  newColumn,
  panelOfKind,
  pickOf,
  placeOf,
  sameDocument,
  targetOfPick,
  validate,
} from './menu-document.ts';
import type { MenuDocument, MenuPanel, MenuTarget } from './menu-types.ts';
import { DOCUMENT, LIMITS, itemOf, uuid } from '../../../test/mega-menus-data.ts';

describe('mega menu targets', () => {
  it.each<['page' | 'category' | 'product', MenuTarget]>([
    ['page', { kind: 'site-page', key: 'offers' }],
    ['page', { kind: 'info-page', key: 'help' }],
    ['page', { kind: 'landing-page', id: uuid(1) }],
    ['category', { kind: 'category', id: uuid(2) }],
    ['product', { kind: 'product', id: uuid(3) }],
  ])('turns a pick of a %s back into the same target', (type, target) => {
    expect(targetOfPick(type, pickOf(target)!)).toEqual(target);
  });

  it('reads an address as a path of the site or as an outside link', () => {
    expect(customTarget(' /offers ', false)).toEqual({
      kind: 'path',
      path: '/offers',
      newTab: false,
    });
    expect(customTarget('https://example.com', true)).toEqual({
      kind: 'external',
      url: 'https://example.com',
      newTab: true,
    });
  });

  it.each([
    ['/offers?page=2', null],
    ['https://example.com/a', null],
    ['', 'required'],
    ['offers', 'format'],
    ['//example.com', 'format'],
    ['/a/../b', 'format'],
    ['http://example.com', 'format'],
    ['https://user:pw@example.com', 'format'],
    ['https://example.com:8080', 'format'],
    ['javascript:alert(1)', 'format'],
    [`/${'a'.repeat(200)}`, 'too-long'],
    [`https://example.com/${'a'.repeat(300)}`, 'too-long'],
  ])('checks the address %s', (address, code) => {
    expect(addressCode(address, LIMITS)).toBe(code);
  });
});

describe('mega menu document', () => {
  it('finds nothing wrong in a whole menu and counts its links as the API does', () => {
    expect(validate(DOCUMENT, LIMITS)).toEqual({});
    // Four links of the bar, two automatic columns of 6, 3 own links, a banner, 3 tiles, 2 links.
    expect(linkCount(DOCUMENT)).toBe(25);
  });

  it('names every place that needs a change', () => {
    const document: MenuDocument = {
      items: [
        itemOf('a', { label: 'x'.repeat(25) }),
        itemOf('b', { target: null }),
        itemOf('c', { target: { kind: 'path', path: '/a', newTab: false } }),
        itemOf('d', {
          panel: {
            kind: 'columns',
            columns: [newColumn('category'), { ...newColumn('links') }],
          },
        }),
      ],
    };
    expect(validate(document, LIMITS)).toEqual({
      'items[0].label': 'too-long',
      'items[1].label': 'required',
      'items[2].label': 'required',
      'items[3].panel.columns[0].categoryId': 'required',
      'items[3].panel.columns[1].title': 'required',
    });
  });

  it('refuses more than 150 links', () => {
    const columns = Array.from({ length: 5 }, () => ({
      ...(newColumn('category') as { kind: 'category' } & ReturnType<typeof newColumn>),
      categoryId: uuid(1),
      limit: 10,
    })) as unknown as Extract<MenuPanel, { kind: 'columns' }>['columns'];
    const items = Array.from({ length: 3 }, (_, n) =>
      itemOf(`item-${n}`, { panel: { kind: 'columns', columns } }),
    );
    expect(validate({ items }, LIMITS)).toEqual({ items: 'too-many-links' });
  });

  it('sends trimmed texts, and null for an empty optional one', () => {
    const [barbecue] = DOCUMENT.items;
    const sent = cleaned({ items: [{ ...barbecue!, label: '  ' }, itemOf('b', { label: ' B ' })] });
    expect(sent.items.map((item) => item.label)).toEqual([null, 'B']);
    expect(sameDocument(cleaned(DOCUMENT), DOCUMENT)).toBe(true);
  });

  it('keeps the columns when only the banner comes or goes, and brings a panel back', () => {
    const panel = DOCUMENT.items[0]!.panel!;
    const plain = panelOfKind('columns', panel, {});
    expect(plain).toEqual({ kind: 'columns', columns: (panel as { columns: unknown }).columns });
    expect(panelOfKind('columns-banner', plain, { 'columns-banner': panel })).toEqual(panel);
    const tiles = panelOfKind('tiles', panel, {});
    expect(tiles).toEqual({ kind: 'tiles', tiles: [] });
    expect(panelOfKind('columns-banner', tiles, { 'columns-banner': panel })).toEqual(panel);
  });

  it('orders and removes by id', () => {
    const [a, b, c] = DOCUMENT.items;
    expect(byIds([a!, b!, c!], [c!.id, a!.id])).toEqual([c, a]);
  });

  it('makes ids the API takes, never the same twice', () => {
    const ids = Array.from({ length: 50 }, () => freshId('column'));
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]{0,31}$/);
  });

  it('reads the places of the API', () => {
    expect(
      mapProblems([
        { path: 'document.items[1].panel.columns[2].links[0].label', code: 'markup' },
        { path: 'document.items[0].panel.banner.image.ref', code: 'surprise' },
      ]),
    ).toEqual({
      'items[1].panel.columns[2].links[0].label': 'markup',
      'items[0].panel.banner.image.ref': 'invalid',
    });
    expect(placeOf('items[1].panel.columns[2].links[0].label')).toEqual({
      item: 1,
      column: 2,
      entry: 0,
    });
    expect(placeOf('items')).toEqual({ item: null, column: null, entry: null });
  });
});
