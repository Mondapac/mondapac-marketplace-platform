import { gzipSync } from 'node:zlib';
import type { Problems } from './fields';
import { MENU_LIMITS, linkCount, parseMenu, type MenuDocument } from './mega-menu';
import { menuTextsOf, publicMenuOf, type PublicMenuSources } from './mega-menu-public';
import type { SiteCategory, SiteLinkFacts, SiteProduct } from './site-links';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const MENU = uuid(0xe1);
const MEAT = uuid(0xc1);
const LAMB = uuid(0xc2);
const BEEF = uuid(0xc3);
const HIDDEN = uuid(0xc4);
const DATES = uuid(0x91);
const GONE = uuid(0xff);
const PICTURE = uuid(0x1a);

const category = (id: string, slug: string, more: Partial<SiteCategory> = {}): SiteCategory => ({
  id,
  slug,
  name: `Name ${slug}`,
  parentId: null,
  inMenu: true,
  imageUrl: null,
  ...more,
});
const byId = (rows: readonly SiteCategory[]) => new Map(rows.map((row) => [row.id, row]));
const facts: SiteLinkFacts = {
  publishedInfoPages: new Set(),
  liveLandingPages: new Map(),
  categories: byId([
    category(MEAT, 'meat', { imageUrl: '/catalog/category-images/AU/x' }),
    category(BEEF, 'beef', { parentId: MEAT }),
    category(HIDDEN, 'hidden', { parentId: MEAT, inMenu: false }),
    category(LAMB, 'lamb', { parentId: MEAT }),
  ]),
  products: new Map<string, SiteProduct>([
    [DATES, { name: 'Ajwa Dates', categoryId: null, imageId: uuid(0x77) }],
  ]),
};

const parsed = (items: unknown[]): MenuDocument => {
  const problems: Problems = [];
  const document = parseMenu(problems, 'document', { items });
  if (document === null) throw new Error(JSON.stringify(problems));
  return document;
};
const link = (id: string, target: object, label: string | null = null) => ({ id, label, target });
const item = (id: string, target: object | null, panel: object | null, label: string | null) => ({
  id,
  label,
  target,
  panel,
});
const cat = (id: string) => ({ kind: 'category', id });
const product = (id: string) => ({ kind: 'product', id });
const OFFERS = { kind: 'site-page', key: 'offers' };

const draw = (items: unknown[], more: Partial<PublicMenuSources> = {}) =>
  publicMenuOf(MENU, parsed(items), {
    facts,
    translated: null,
    libraryImage: (ref) => (ref === PICTURE ? `/pictures/${ref}` : null),
    ...more,
  });

describe('publicMenuOf', () => {
  it('fills an automatic column from the live subcategories in catalog order, up to its limit', () => {
    const column = { id: 'auto', kind: 'category', title: null, categoryId: MEAT, limit: 10 };
    const panel = (limit: number, title: string | null = null) => ({
      kind: 'columns',
      columns: [{ ...column, limit, title }],
    });
    expect(draw([item('meat', cat(MEAT), panel(10), null)])).toEqual([
      {
        id: 'meat',
        label: 'Name meat',
        link: { href: '/c/meat', newTab: false, external: false },
        panel: {
          kind: 'columns',
          banner: null,
          columns: [
            {
              id: 'auto',
              title: 'Name meat',
              href: '/c/meat',
              links: [
                { id: BEEF, label: 'Name beef', href: '/c/beef', newTab: false, external: false },
                { id: LAMB, label: 'Name lamb', href: '/c/lamb', newTab: false, external: false },
              ],
            },
          ],
        },
      },
    ]);
    expect(draw([item('meat', null, panel(1, 'Cuts'), 'Meat')])[0]?.panel).toMatchObject({
      columns: [{ title: 'Cuts', links: [{ id: BEEF }] }],
    });
  });

  it('leaves out what is not live, then a column, panel or item with nothing left', () => {
    const columns = (...links: object[]) => ({
      kind: 'columns',
      columns: [{ id: `c-${links.length}`, kind: 'links', title: 'Column', links }],
    });
    const drawn = draw([
      // Its own target is gone, the panel is not, and the admin named it: no "See all".
      item('kept', product(GONE), columns(link('a', OFFERS), link('b', cat(HIDDEN))), 'Kept'),
      // Without a name of the admin's own there is nothing to call it.
      item('no-name', product(GONE), { kind: 'list', links: [link('c', OFFERS)] }, null),
      // An empty panel: a plain link stays, an item that led nowhere else goes.
      item('plain', OFFERS, { kind: 'list', links: [link('d', product(GONE))] }, null),
      item('nothing', null, { kind: 'list', links: [link('e', cat(GONE))] }, 'Nothing'),
      item('dead', cat(HIDDEN), null, 'Dead'),
    ]);
    expect(drawn.map((entry) => entry.id)).toEqual(['kept', 'plain']);
    expect(drawn[0]).toMatchObject({ link: null, panel: { columns: [{ links: [{ id: 'a' }] }] } });
    expect(drawn[1]).toMatchObject({ label: 'Offers', link: { href: '/offers' }, panel: null });
  });

  it('shows a banner only with a live target and a picture; without columns it stands alone', () => {
    const banner = (target: object, ref = PICTURE) => ({
      id: 'sale',
      image: { ref, alt: 'Dates' },
      title: 'Ramadan',
      text: null,
      linkLabel: 'Shop',
      target,
    });
    const shown = (value: object) =>
      draw([item('x', null, { kind: 'columns-banner', columns: [], banner: value }, 'X')])[0]
        ?.panel;
    expect(shown(banner(product(DATES)))).toEqual({
      kind: 'columns',
      columns: [],
      banner: {
        id: 'sale',
        title: 'Ramadan',
        text: null,
        label: 'Shop',
        href: `/p/ajwa-dates-${DATES}`,
        newTab: false,
        external: false,
        image: { kind: 'library', path: `/pictures/${PICTURE}`, alt: 'Dates' },
      },
    });
    expect(shown(banner(product(GONE)))).toBeUndefined();
    expect(shown(banner(OFFERS, uuid(0x1b)))).toBeUndefined();
  });

  it('gives a tile its own picture, else that of its category or product, else none', () => {
    const tile = (id: string, target: object, ref: string | null) => ({
      ...link(id, target),
      image: ref === null ? null : { ref, alt: 'Own' },
    });
    const drawn = draw([
      item(
        'x',
        null,
        {
          kind: 'tiles',
          tiles: [
            tile('own', cat(MEAT), PICTURE),
            tile('lost', cat(MEAT), uuid(0x1b)),
            tile('product', product(DATES), null),
            tile('art', OFFERS, null),
          ],
        },
        'X',
      ),
    ]);
    expect(drawn[0]?.panel).toMatchObject({
      tiles: [
        { id: 'own', image: { kind: 'library', path: `/pictures/${PICTURE}`, alt: 'Own' } },
        { id: 'lost', image: { kind: 'category', path: '/catalog/category-images/AU/x', alt: '' } },
        { id: 'product', image: { kind: 'product', productId: DATES, imageId: uuid(0x77) } },
        { id: 'art', image: null },
      ],
    });
  });

  it('answers a reviewed translation where it meets the checks, and names of pages too', () => {
    const items = [item('offers', OFFERS, null, null), item('own', OFFERS, null, "Eid's {best}")];
    const texts = menuTextsOf(MENU, parsed(items));
    expect(texts).toEqual([
      { key: `page.m-${MENU}.offers.label`, english: 'Offers' },
      { key: `page.m-${MENU}.own.label`, english: "Eid''s '{'best'}'" },
    ]);
    const labels = (translated: Record<string, string>) =>
      draw(items, { translated }).map((entry) => entry.label);
    expect(labels({ [texts[0]!.key]: 'پیشنهادها' })).toEqual(['پیشنهادها', "Eid's {best}"]);
    // Markup, a placeholder and a text far too long: the English stays.
    for (const bad of ['<b>x</b>', '{name}', 'x'.repeat(MENU_LIMITS.itemLabel * 2 + 1)]) {
      expect(labels({ [texts[0]!.key]: bad })[0]).toBe('Offers');
    }
  });
});

describe('menuTextsOf', () => {
  it('has every text once, also of a dead entry, and none for a name catalog owns', () => {
    const document = parsed([
      item(
        'meat',
        cat(GONE),
        {
          kind: 'columns-banner',
          columns: [
            { id: 'auto', kind: 'category', title: null, categoryId: MEAT, limit: 3 },
            { id: 'hand', kind: 'links', title: 'Hand', links: [link('l1', product(GONE), 'Own')] },
          ],
          banner: {
            id: 'sale',
            image: { ref: PICTURE, alt: 'Alt' },
            title: 'Title',
            text: 'Text',
            linkLabel: 'Go',
            target: OFFERS,
          },
        },
        null,
      ),
    ]);
    const texts = menuTextsOf(MENU, document);
    expect(texts.map((entry) => entry.key.replace(`page.m-${MENU}.`, ''))).toEqual([
      'hand.title',
      'l1.label',
      'sale.title',
      'sale.text',
      'sale.label',
      'sale.alt',
    ]);
    expect(new Set(texts.map((entry) => entry.key)).size).toBe(texts.length);
  });
});

describe('the size of the answer (design v6: at most 12 KB compressed)', () => {
  // The fullest menu there may be: 150 entries, real words of different lengths, products with
  // their long addresses. A menu of categories only is far smaller.
  const WORDS =
    'lamb beef chicken basmati rice fresh organic dates olive oil family pack spice yoghurt bread'.split(
      ' ',
    );
  let seed = 7;
  const next = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const words = (count: number) =>
    Array.from({ length: count }, () => WORDS[next(WORDS.length)]).join(' ');
  const randomId = () =>
    `01990000-${[4, 4, 4, 12].map((size) => Array.from({ length: size }, () => next(16).toString(16)).join('')).join('-')}`.replace(
      /^(.{14})./u,
      '$17',
    );

  it('stays within the target for a full menu', () => {
    const products = new Map<string, SiteProduct>();
    const categories: SiteCategory[] = [];
    const target = (n: number) => {
      const id = randomId();
      if (n % 3 === 0) {
        products.set(id, { name: words(6), categoryId: null, imageId: randomId() });
        return product(id);
      }
      categories.push(category(id, words(2).replace(' ', '-'), { name: words(2) }));
      return cat(id);
    };
    let n = 0;
    const links = (count: number) =>
      Array.from({ length: count }, () => {
        n += 1;
        return link(`l${n}`, target(n), n % 2 === 0 ? words(3).slice(0, 40).trim() : null);
      });
    const document = parsed(
      Array.from({ length: 3 }, (_, i) =>
        item(
          `i${i}`,
          OFFERS,
          {
            kind: 'columns',
            columns: Array.from({ length: 5 }, (_, c) => ({
              id: `i${i}c${c}`,
              kind: 'links',
              title: words(2),
              links: links(c === 4 ? 9 : 10),
            })),
          },
          words(2).slice(0, 24).trim(),
        ),
      ),
    );
    expect(linkCount(document)).toBe(MENU_LIMITS.links);
    const answer = JSON.stringify({
      menu: {
        id: MENU,
        version: 12,
        language: null,
        items: publicMenuOf(MENU, document, {
          facts: { ...facts, categories: byId(categories), products },
          translated: null,
          libraryImage: () => null,
        }),
      },
      variesByPage: true,
    });
    const bytes = gzipSync(answer).length;
    if (process.env['MENU_SIZE'] !== undefined) {
      process.stdout.write(`full menu: ${answer.length} bytes, ${bytes} compressed\n`);
    }
    expect(bytes).toBeLessThanOrEqual(12 * 1024);
  });
});
