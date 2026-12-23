// The starting templates of a new post (blog upgrade spec, section 6, sample 5). A template puts a
// few blocks in the body: headings that already say something are saved with the new draft, and
// the empty blocks between them carry a hint (shown as the field's placeholder) and are seeded by
// the editor when it opens on that fresh draft. An empty block is never saved, so the hints never
// reach the API. A template's product cards and seller card start empty (nothing picked), so they
// are not saved either until something is picked.

import type { PostKind } from '../types.ts';
import { emptyBlock, newBlock, type EditBlock } from './editor-model.ts';
import type { ApiBlock } from './types.ts';

export const TEMPLATE_IDS = [
  'recipe',
  'product-story',
  'seller-intro',
  'brand-intro',
  'event-outline',
  'announcement',
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];
export type StartFrom = TemplateId | 'blank';

export const isTemplateId = (value: unknown): value is TemplateId =>
  typeof value === 'string' && (TEMPLATE_IDS as readonly string[]).includes(value);

/** The templates offered for each kind, the first one chosen by default. Blank is always last. */
export const TEMPLATES_BY_KIND: Readonly<Record<PostKind, readonly TemplateId[]>> = {
  product: ['recipe', 'product-story', 'seller-intro'],
  brand: ['brand-intro'],
  event: ['event-outline'],
  news: ['announcement'],
};

/**
 * One block of a template. `heading` carries its text (a message key); every other block is empty
 * with a hint (a message key) that tells the writer what goes there.
 */
type Part =
  | { readonly type: 'heading'; readonly text: string }
  | { readonly type: 'paragraph'; readonly hint: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly hint: string }
  | { readonly type: 'quote'; readonly hint: string }
  | { readonly type: 'tip'; readonly hint: string }
  | { readonly type: 'product_cards' }
  | { readonly type: 'seller_card' };

const PARTS: Readonly<Record<TemplateId, readonly Part[]>> = {
  recipe: [
    { type: 'paragraph', hint: 'recipe.intro' },
    { type: 'heading', text: 'recipe.ingredients' },
    { type: 'list', ordered: false, hint: 'recipe.ingredients-hint' },
    { type: 'heading', text: 'recipe.method' },
    { type: 'list', ordered: true, hint: 'recipe.method-hint' },
    { type: 'product_cards' },
    { type: 'tip', hint: 'recipe.tip' },
  ],
  'product-story': [
    { type: 'paragraph', hint: 'product-story.intro' },
    { type: 'heading', text: 'product-story.why' },
    { type: 'paragraph', hint: 'product-story.why-hint' },
    { type: 'product_cards' },
    { type: 'quote', hint: 'product-story.quote' },
  ],
  'seller-intro': [
    { type: 'paragraph', hint: 'seller-intro.intro' },
    { type: 'heading', text: 'seller-intro.sell' },
    { type: 'paragraph', hint: 'seller-intro.sell-hint' },
    { type: 'seller_card' },
    { type: 'product_cards' },
  ],
  'brand-intro': [
    { type: 'paragraph', hint: 'brand-intro.intro' },
    { type: 'heading', text: 'brand-intro.range' },
    { type: 'paragraph', hint: 'brand-intro.range-hint' },
    { type: 'heading', text: 'brand-intro.origin' },
    { type: 'paragraph', hint: 'brand-intro.origin-hint' },
  ],
  'event-outline': [
    { type: 'paragraph', hint: 'event-outline.intro' },
    { type: 'heading', text: 'event-outline.who' },
    { type: 'paragraph', hint: 'event-outline.who-hint' },
    { type: 'tip', hint: 'event-outline.tip' },
  ],
  announcement: [
    { type: 'paragraph', hint: 'announcement.intro' },
    { type: 'heading', text: 'announcement.means' },
    { type: 'list', ordered: false, hint: 'announcement.means-hint' },
  ],
};

/** Looks up a template message (`blog.editor.template.<key>`). */
export type TemplateText = (key: string) => string;

/** The blocks saved with the new draft: the template's headings, in order. */
export function templateBody(id: TemplateId, text: TemplateText): ApiBlock[] {
  return PARTS[id]
    .filter((part): part is Extract<Part, { type: 'heading' }> => part.type === 'heading')
    .map((part) => ({ type: 'heading', level: 2, text: text(part.text) }));
}

/** The editor's blocks of a template: the saved headings and the empty blocks with their hints. */
export function templateBlocks(id: TemplateId, text: TemplateText): EditBlock[] {
  return PARTS[id].map((part): EditBlock => {
    switch (part.type) {
      case 'heading':
        return { ...emptyBlock('heading'), text: text(part.text) } as EditBlock;
      case 'list': {
        const block = emptyBlock('list');
        return { ...block, ordered: part.ordered, hint: text(part.hint) } as EditBlock;
      }
      case 'product_cards':
      case 'seller_card':
        return newBlock(part.type);
      default:
        return { ...emptyBlock(part.type), hint: text(part.hint) } as EditBlock;
    }
  });
}

/**
 * Whether a saved body is exactly what a template saves (its headings, nothing written yet), so the
 * editor may lay the template's empty blocks back around them.
 */
export function bodyIsFreshTemplate(
  id: TemplateId,
  body: readonly ApiBlock[],
  text: TemplateText,
): boolean {
  return JSON.stringify(body) === JSON.stringify(templateBody(id, text));
}
