// The Seller terms as the seller reads them beside the tick (VER-11): the published source text,
// from GET storefront/pages/seller-terms without a language. What the seller agrees to must be the
// whole text, so nothing is cut or left out: a part this panel cannot draw answers null, and the
// page then takes no agreement: a picture is such a part, because it can carry words. A link that is not a site path or https keeps its words only.

export interface TermsSpan {
  readonly text: string;
  readonly href: string | null;
}

export type TermsBlock =
  | { readonly type: 'heading'; readonly level: 2 | 3; readonly text: string }
  | { readonly type: 'paragraph'; readonly spans: readonly TermsSpan[] }
  | { readonly type: 'list'; readonly items: readonly (readonly TermsSpan[])[] }
  /** The "Show all" link beside a section's title, as the site shows it. */
  | { readonly type: 'show-all'; readonly title: string; readonly href: string };

export interface SellerTermsText {
  readonly versionNo: number;
  readonly blocks: readonly TermsBlock[];
}

type Json = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/** Thrown inside the parser for a part that cannot be shown. */
class Unreadable extends Error {}

function listOf(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Unreadable();
  return value;
}

/** A link of the terms: a site path on the shop's own address, or https; otherwise no link. */
export function termsHref(value: unknown, siteOrigin: string | null): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  if (/^\/(?![/\\])[^\s\u0000-\u001f\u007f]*$/u.test(value)) {
    return siteOrigin === null ? null : `${siteOrigin}${value}`;
  }
  try {
    return !value.startsWith('/') && new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

/** The published terms out of the page read, or null when they are not published or not readable. */
export function sellerTermsOf(body: unknown, siteOrigin: string | null): SellerTermsText | null {
  if (!isObject(body) || body['kind'] !== 'page' || !isObject(body['page'])) return null;
  const { versionNo, slots, layout } = body['page'];
  if (typeof versionNo !== 'number' || !Number.isInteger(versionNo) || versionNo < 1) return null;

  const spans = (value: unknown): TermsSpan[] =>
    listOf(value).map((span) => {
      if (!isObject(span) || typeof span['text'] !== 'string') throw new Unreadable();
      return { text: span['text'], href: termsHref(span['href'], siteOrigin) };
    });
  const paragraph = (value: unknown): TermsBlock[] => {
    const parts = spans(value);
    return parts.length === 0 ? [] : [{ type: 'paragraph', spans: parts }];
  };
  const heading = (value: unknown, level: 2 | 3): TermsBlock[] =>
    filled(value) ? [{ type: 'heading', level, text: value }] : [];
  /** The optional button under a section: its words are part of the text. */
  const action = (config: Json): TermsBlock[] =>
    filled(config['ctaLabel'])
      ? [
          {
            type: 'paragraph',
            spans: [{ text: config['ctaLabel'], href: termsHref(config['href'], siteOrigin) }],
          },
        ]
      : [];
  const textBlock = (block: unknown): TermsBlock[] => {
    if (!isObject(block)) throw new Unreadable();
    switch (block['type']) {
      case 'heading':
        return heading(block['text'], block['level'] === 3 ? 3 : 2);
      case 'paragraph':
        return paragraph(block['spans']);
      case 'list':
        return [{ type: 'list', items: listOf(block['items']).map(spans) }];
      default:
        throw new Unreadable();
    }
  };
  const module = (placed: unknown): TermsBlock[] => {
    if (!isObject(placed) || !isObject(placed['config'])) throw new Unreadable();
    const config = placed['config'];
    switch (placed['module']) {
      case 'text-block':
        return [...listOf(config['blocks']).flatMap(textBlock), ...action(config)];
      case 'image-text':
        if (config['image'] !== undefined && config['image'] !== null) throw new Unreadable();
        return [...heading(config['heading'], 2), ...paragraph(config['body']), ...action(config)];
      case 'faq':
        return [
          ...heading(config['title'], 2),
          ...listOf(config['items']).flatMap((item) => {
            if (!isObject(item)) throw new Unreadable();
            return [...heading(item['question'], 3), ...paragraph(item['answer'])];
          }),
        ];
      default:
        throw new Unreadable();
    }
  };
  /** The site draws the link only beside a title, and only to a page of its own. */
  const showAll = (section: Json): TermsBlock[] => {
    const target = isObject(section['seeAll']) ? section['seeAll']['path'] : null;
    if (typeof target !== 'string' || !target.startsWith('/')) return [];
    const href = termsHref(target, siteOrigin);
    return filled(section['title']) && href !== null
      ? [{ type: 'show-all', title: section['title'], href }]
      : [];
  };
  /**
   * The modules of a slot in the order of the page's layout, each section after its title. Without
   * a layout they follow one another. A layout that does not hold every module once is not read.
   */
  const inLayout = (slot: Json): TermsBlock[] => {
    const modules = listOf(slot['modules']);
    if (layout === undefined || layout === null) return modules.flatMap(module);
    if (!isObject(layout) || typeof slot['key'] !== 'string') throw new Unreadable();
    const sections = layout[slot['key']];
    if (sections === undefined || sections === null) return modules.flatMap(module);
    const waiting = new Map(
      modules.map((placed) => [isObject(placed) ? placed['id'] : null, placed]),
    );
    const blocks = listOf(sections).flatMap((section) => {
      if (!isObject(section)) throw new Unreadable();
      const placed = listOf(section['columns']).flatMap((column) => {
        if (!isObject(column)) throw new Unreadable();
        return listOf(column['modules']).flatMap((id) => {
          if (!waiting.has(id)) throw new Unreadable();
          const found = waiting.get(id);
          waiting.delete(id);
          return module(found);
        });
      });
      return [...heading(section['title'], 2), ...showAll(section), ...placed];
    });
    if (waiting.size > 0) throw new Unreadable();
    return blocks;
  };
  try {
    const blocks = listOf(slots).flatMap((slot) => {
      if (!isObject(slot)) throw new Unreadable();
      return inLayout(slot);
    });
    return blocks.length === 0 ? null : { versionNo, blocks };
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}
