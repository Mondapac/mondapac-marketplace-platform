// The editor's working copy of a version and its way to and from the API body. Every block type of
// the API has its control: text blocks are typed, an image is chosen in the media library, product
// cards and a seller card are picked with the shared pickers. A block of a type this panel does not
// know yet travels as a `kept` block: shown, movable and removable, never altered, so saving the
// text never loses it.

import { eventContentOf, eventFormOf, type EventForm } from './event-model.ts';
import type { ApiBlock, ApiContent, ApiLink } from './types.ts';

/** What a template's empty block says it is for (its placeholder); never saved. */
interface Hinted {
  readonly hint?: string;
}

export type EditBlock =
  | ({ readonly key: string; readonly type: 'paragraph'; readonly text: string } & Hinted)
  | ({
      readonly key: string;
      readonly type: 'heading';
      readonly level: 2 | 3;
      readonly text: string;
    } & Hinted)
  | ({
      readonly key: string;
      readonly type: 'list';
      readonly ordered: boolean;
      readonly text: string;
    } & Hinted)
  | ({
      readonly key: string;
      readonly type: 'quote';
      readonly text: string;
      readonly by: string;
    } & Hinted)
  | ({
      readonly key: string;
      readonly type: 'tip';
      readonly title: string;
      readonly text: string;
    } & Hinted)
  | {
      readonly key: string;
      readonly type: 'image';
      /** Empty while a new block has no picture yet; such a block is not saved. */
      readonly imageId: string;
      readonly alt: string;
      readonly caption: string;
    }
  | {
      readonly key: string;
      readonly type: 'product_cards';
      /** Empty while nothing is picked yet; such a block is not saved. */
      readonly productIds: readonly string[];
    }
  | {
      readonly key: string;
      readonly type: 'seller_card';
      /** Empty while no seller is picked yet; such a block is not saved. */
      readonly sellerId: string;
    }
  | { readonly key: string; readonly type: 'kept'; readonly block: ApiBlock };

/** The kinds of block a writer can add (the "/" menu and Add block). */
export type NewBlockType = TextBlockType | 'image' | 'product_cards' | 'seller_card';

export type TextBlockType = 'paragraph' | 'heading' | 'list' | 'quote' | 'tip';
export const TEXT_BLOCK_TYPES: readonly TextBlockType[] = [
  'paragraph',
  'heading',
  'list',
  'quote',
  'tip',
];
export const NEW_BLOCK_TYPES: readonly NewBlockType[] = [
  ...TEXT_BLOCK_TYPES,
  'image',
  'product_cards',
  'seller_card',
];
export const isTextBlockType = (type: string): type is TextBlockType =>
  (TEXT_BLOCK_TYPES as readonly string[]).includes(type);

export interface Draft {
  readonly title: string;
  readonly excerpt: string;
  readonly blocks: readonly EditBlock[];
  readonly coverImageId: string;
  readonly coverAlt: string;
  readonly seoTitle: string;
  readonly seoDescription: string;
  readonly authorDisplay: string;
  readonly categoryId: string;
  readonly tagIds: readonly string[];
  readonly slug: string;
  /** What the editor never edits and sends back as it came. */
  readonly links: readonly ApiLink[];
  readonly event: EventForm | null;
}

let counter = 0;
export const newKey = (): string => `b${++counter}`;

/** One list item per non-empty line. */
export const itemsOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function blockFromApi(block: ApiBlock): EditBlock {
  const key = newKey();
  switch (block.type) {
    case 'paragraph':
      return { key, type: 'paragraph', text: block.text };
    case 'heading':
      return { key, type: 'heading', level: block.level, text: block.text };
    case 'list':
      return { key, type: 'list', ordered: block.ordered, text: block.items.join('\n') };
    case 'quote':
      return { key, type: 'quote', text: block.text, by: block.attribution ?? '' };
    case 'tip':
      return { key, type: 'tip', title: block.title ?? '', text: block.text };
    case 'image':
      return {
        key,
        type: 'image',
        imageId: block.imageId,
        alt: block.alt,
        caption: block.caption ?? '',
      };
    case 'product_cards':
      return { key, type: 'product_cards', productIds: block.productIds };
    case 'seller_card':
      return { key, type: 'seller_card', sellerId: block.sellerId };
    default:
      return { key, type: 'kept', block };
  }
}

/** A new image block with no picture chosen yet. */
export function emptyImageBlock(): EditBlock {
  return { key: newKey(), type: 'image', imageId: '', alt: '', caption: '' };
}

export function emptyBlock(type: TextBlockType): EditBlock {
  const key = newKey();
  switch (type) {
    case 'paragraph':
      return { key, type, text: '' };
    case 'heading':
      return { key, type, level: 2, text: '' };
    case 'list':
      return { key, type, ordered: false, text: '' };
    case 'quote':
      return { key, type, text: '', by: '' };
    case 'tip':
      return { key, type, title: '', text: '' };
  }
}

/** A new empty block of any type a writer can add. */
export function newBlock(type: NewBlockType): EditBlock {
  switch (type) {
    case 'image':
      return emptyImageBlock();
    case 'product_cards':
      return { key: newKey(), type, productIds: [] };
    case 'seller_card':
      return { key: newKey(), type, sellerId: '' };
    default:
      return emptyBlock(type);
  }
}

/**
 * The same block as another text type, keeping its text (a list's items become lines, and lines
 * become a list's items; a heading is one line). Its key stays, so its place stays too. A block
 * that is not text is returned as it is.
 */
export function changeType(block: EditBlock, to: TextBlockType): EditBlock {
  if (!isTextBlockType(block.type) || block.type === to) return block;
  const { text: was } = block as Extract<EditBlock, { type: TextBlockType }>;
  const text = to === 'heading' ? itemsOf(was).join(' ') : was;
  const fresh = emptyBlock(to);
  return { ...fresh, key: block.key, text } as EditBlock;
}

/** Whether changing `block` to `to` loses text the writer typed (shown with an Undo). */
export function dropsText(block: EditBlock, to: TextBlockType): boolean {
  if (block.type === to) return false;
  if (block.type === 'quote' && block.by.trim() !== '') return true;
  if (block.type === 'tip' && block.title.trim() !== '') return true;
  if (to !== 'heading' || !isTextBlockType(block.type)) return false;
  const { text } = block as Extract<EditBlock, { type: TextBlockType }>;
  return itemsOf(text).length > 1;
}

/** A copy of block `index` placed right after it, with a key of its own. */
export function duplicate(blocks: readonly EditBlock[], index: number): EditBlock[] {
  const block = blocks[index];
  if (block === undefined) return [...blocks];
  const copy = { ...block, key: newKey() } as EditBlock;
  return [...blocks.slice(0, index + 1), copy, ...blocks.slice(index + 1)];
}

/** `block` placed at `index` (0 is before the first block, the length is after the last). */
export function insertAt(
  blocks: readonly EditBlock[],
  index: number,
  block: EditBlock,
): EditBlock[] {
  const at = Math.max(0, Math.min(index, blocks.length));
  return [...blocks.slice(0, at), block, ...blocks.slice(at)];
}

export function draftOf(content: ApiContent, slug: string, zone = 'UTC'): Draft {
  return {
    title: content.title,
    excerpt: content.excerpt,
    blocks: content.body.map(blockFromApi),
    coverImageId: content.coverImageId ?? '',
    coverAlt: content.coverAlt ?? '',
    seoTitle: content.seoTitle ?? '',
    seoDescription: content.seoDescription ?? '',
    authorDisplay: content.authorDisplay ?? '',
    categoryId: content.categoryId ?? '',
    tagIds: content.tagIds,
    slug,
    links: content.links,
    event: eventFormOf(content.event, zone),
  };
}

function blockBody(block: EditBlock): ApiBlock {
  switch (block.type) {
    case 'paragraph':
      return { type: 'paragraph', text: block.text.trim() };
    case 'heading':
      return { type: 'heading', level: block.level, text: block.text.trim() };
    case 'list':
      return { type: 'list', ordered: block.ordered, items: itemsOf(block.text) };
    case 'quote':
      return {
        type: 'quote',
        text: block.text.trim(),
        attribution: block.by.trim() === '' ? null : block.by.trim(),
      };
    case 'tip':
      return {
        type: 'tip',
        title: block.title.trim() === '' ? null : block.title.trim(),
        text: block.text.trim(),
      };
    case 'image':
      return {
        type: 'image',
        imageId: block.imageId,
        alt: block.alt.trim(),
        caption: block.caption.trim() === '' ? null : block.caption.trim(),
      };
    case 'product_cards':
      return { type: 'product_cards', productIds: block.productIds };
    case 'seller_card':
      return { type: 'seller_card', sellerId: block.sellerId };
    case 'kept':
      return block.block;
  }
}

/** A text block that has nothing in it is left out of what is saved. */
/** A block with nothing in it, which a save leaves out. */
export const isBlank = (block: EditBlock): boolean => {
  switch (block.type) {
    case 'list':
      return itemsOf(block.text).length === 0;
    case 'kept':
      return false;
    case 'product_cards':
      return block.productIds.length === 0;
    case 'seller_card':
      return block.sellerId === '';
    case 'image':
      // Only the picture counts: a chosen picture is saved even with its alt text still empty.
      return block.imageId === '';
    default:
      return block.text.trim() === '';
  }
};

/**
 * The position block `index` has in the saved body, which leaves blank blocks out: the API names a
 * refused block by that position (`content.body[2].imageId`). Null when the block is not saved.
 */
export function savedIndexOf(blocks: readonly EditBlock[], index: number): number | null {
  const block = blocks[index];
  if (block === undefined || isBlank(block)) return null;
  return blocks.slice(0, index).filter((entry) => !isBlank(entry)).length;
}

/** Whether a cover is chosen but has no alt text yet (the editor asks for it). */
export const coverNeedsAlt = (draft: Pick<Draft, 'coverImageId' | 'coverAlt'>): boolean =>
  draft.coverImageId.trim() !== '' && draft.coverAlt.trim() === '';

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** The `content` of a save-draft body. */
export function contentOf(draft: Draft): ApiContent {
  return {
    title: draft.title.trim(),
    excerpt: draft.excerpt.trim(),
    body: draft.blocks.filter((block) => !isBlank(block)).map(blockBody),
    coverImageId: orNull(draft.coverImageId),
    coverAlt: orNull(draft.coverAlt),
    seoTitle: orNull(draft.seoTitle),
    seoDescription: orNull(draft.seoDescription),
    authorDisplay: orNull(draft.authorDisplay),
    categoryId: orNull(draft.categoryId),
    tagIds: draft.tagIds,
    links: draft.links,
    event: eventContentOf(draft.event),
  };
}

/** Whether the working copy differs from what is saved (what the unsaved bar asks). */
export function isDirty(draft: Draft, saved: Draft): boolean {
  return (
    JSON.stringify(contentOf(draft)) !== JSON.stringify(contentOf(saved)) ||
    draft.slug.trim() !== saved.slug
  );
}

export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}
