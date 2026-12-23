import { parseModuleConfig, type ModuleKey } from './modules';
import { MODULE_MIN_WIDTH } from './layout';

// Page editor PR 2.4: the layout options of each module and the new Tiles module. An option left
// out stays out of the stored settings, so a page saved before the options existed is unchanged.

const IMAGE = { ref: 'hero-1', alt: 'Fresh produce' };
const LIBRARY = { ref: '01990000-0000-7000-8000-0000000000a1', alt: 'Dates' };
const parse = (module: ModuleKey, value: unknown) => parseModuleConfig(module, value);
const codes = (result: ReturnType<typeof parseModuleConfig>) =>
  result.ok ? [] : result.problems.map((p) => `${p.path}:${p.code}`);
const tile = (n: number) => ({ title: `Tile ${n}`, href: `/c/tile-${n}`, image: LIBRARY });
const tiles = (count: number) => Array.from({ length: count }, (_, i) => tile(i + 1));

describe('module layout options', () => {
  it('keeps an old banner exactly as it was', () => {
    const result = parse('banner', { title: 'Sale', image: IMAGE });
    expect(result).toEqual({ ok: true, config: { title: 'Sale', image: IMAGE } });
  });

  it('stores the banner choices and refuses a value outside its list', () => {
    const ok = parse('banner', {
      title: 'Sale',
      image: LIBRARY,
      textPlacement: 'beside',
      textAlign: 'center',
      height: 'high',
    });
    expect(ok.ok && ok.config.height).toBe('high');
    expect(codes(parse('banner', { title: 'Sale', image: IMAGE, height: 'huge' }))).toEqual([
      'config.height:enum',
    ]);
    expect(codes(parse('banner', { title: 'Sale', image: IMAGE, textAlign: 'end' }))).toEqual([
      'config.textAlign:enum',
    ]);
  });

  it('takes the options of the other modules', () => {
    expect(
      parse('image-text', {
        image: IMAGE,
        heading: 'H',
        body: [{ text: 'b' }],
        imageShare: 'third',
      }).ok,
    ).toBe(true);
    expect(
      codes(
        parse('image-text', {
          image: IMAGE,
          heading: 'H',
          body: [{ text: 'b' }],
          imageShare: 'wide',
        }),
      ),
    ).toEqual(['config.imageShare:enum']);
    expect(parse('info-strip', { items: [{ icon: 'delivery' }], view: 'grid' }).ok).toBe(true);
    expect(codes(parse('info-strip', { items: [{ icon: 'delivery' }], view: 'tiles' }))).toEqual([
      'config.view:enum',
    ]);
    expect(parse('category-circles', { shape: 'tile' }).ok).toBe(true);
    expect(
      parse('faq', { items: [{ question: 'Q', answer: [{ text: 'A' }] }], columns: 2 }).ok,
    ).toBe(true);
    expect(
      codes(parse('faq', { items: [{ question: 'Q', answer: [{ text: 'A' }] }], columns: 3 })),
    ).toEqual(['config.columns:range']);
    expect(parse('brand-header', { name: 'Brand', backdrop: LIBRARY }).ok).toBe(true);
  });

  it('asks a text block button for both its words and its link', () => {
    const blocks = [{ type: 'paragraph', spans: [{ text: 'Hello' }] }];
    expect(parse('text-block', { blocks, align: 'center' }).ok).toBe(true);
    expect(parse('text-block', { blocks, ctaLabel: 'Read', href: '/help' }).ok).toBe(true);
    expect(codes(parse('text-block', { blocks, ctaLabel: 'Read' }))).toEqual([
      'config.href:required',
    ]);
    expect(codes(parse('text-block', { blocks, href: '/help' }))).toEqual([
      'config.ctaLabel:required',
    ]);
    expect(
      codes(parse('text-block', { blocks, href: 'javascript:alert(1)', ctaLabel: 'x' })),
    ).toEqual(['config.href:format']);
  });
});

describe('tiles module', () => {
  it('is a row of two to twelve tiles by default', () => {
    const result = parse('tiles', { items: tiles(5) });
    expect(result.ok && result.config.view).toBe('row');
    expect(codes(parse('tiles', { items: tiles(1) }))).toEqual(['config.items:count']);
    expect(parse('tiles', { items: tiles(12) }).ok).toBe(true);
    expect(codes(parse('tiles', { items: tiles(13) }))).toEqual(['config.items:count']);
  });

  it('holds at most four tiles in the fixed grid', () => {
    expect(parse('tiles', { view: 'grid', items: tiles(4) }).ok).toBe(true);
    expect(codes(parse('tiles', { view: 'grid', items: tiles(5) }))).toEqual([
      'config.items:count',
    ]);
  });

  it('needs a title and a link on every tile, and a picture with its description', () => {
    expect(codes(parse('tiles', { items: [tile(1), { title: 'No link' }] }))).toEqual([
      'config.items[1].href:required',
    ]);
    expect(codes(parse('tiles', { items: [tile(1), { href: '/x' }] }))).toEqual([
      'config.items[1].title:required',
    ]);
    expect(
      codes(
        parse('tiles', { items: [tile(1), { title: 'T', href: '/x', image: { ref: 'hero-1' } }] }),
      ),
    ).toEqual(['config.items[1].image.alt:required']);
  });

  it('takes a palette colour for a tile without a picture, never a free colour', () => {
    expect(parse('tiles', { items: [{ title: 'A', href: '/a', tone: 'brand' }, tile(2)] }).ok).toBe(
      true,
    );
    expect(
      codes(parse('tiles', { items: [{ title: 'A', href: '/a', tone: '#ff0000' }, tile(2)] })),
    ).toEqual(['config.items[0].tone:enum']);
  });

  it('allows only a site path or https as a link and no other field', () => {
    expect(
      codes(parse('tiles', { items: [{ title: 'A', href: 'http://x.test' }, tile(2)] })),
    ).toEqual(['config.items[0].href:format']);
    expect(
      codes(parse('tiles', { items: [{ title: 'A', href: '/a', extra: 1 }, tile(2)] })),
    ).toEqual(['config.items[0].extra:unknown-field']);
    expect(codes(parse('tiles', { items: tiles(2), title: 'x' }))).toEqual([
      'config.title:unknown-field',
    ]);
  });

  it('fits a column of half the page, and a phone may swipe it', () => {
    expect(MODULE_MIN_WIDTH.tiles).toBe('half');
  });
});
