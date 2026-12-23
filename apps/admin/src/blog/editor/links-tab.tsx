'use client';

import { useTranslations } from 'next-intl';
import { ShowcaseBrandField } from '../../content/showcases/showcase-brand-field.tsx';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import {
  SiteCategoryPickerField,
  useSiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import type { EditBlock } from './editor-model.ts';
import { LIMITS, type ApiLink } from './types.ts';

/** The link types the tab picks, in the order they show. Pages wait for a later release. */
const PICKED = ['product', 'brand', 'seller', 'category'] as const;
type PickedType = (typeof PICKED)[number];

/** The products and sellers the card blocks link by themselves (the API adds them on save). */
export function cardLinks(blocks: readonly EditBlock[]): {
  readonly product: ReadonlySet<string>;
  readonly seller: ReadonlySet<string>;
} {
  const product = new Set<string>();
  const seller = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'product_cards') for (const id of block.productIds) product.add(id);
    if (block.type === 'seller_card' && block.sellerId !== '') seller.add(block.sellerId);
  }
  return { product, seller };
}

/**
 * The links of a post with the picks of one type replaced. The cards' own links stay (they come
 * back on every save anyway); the other types keep their place.
 */
export function withLinks(
  links: readonly ApiLink[],
  type: PickedType,
  ids: readonly string[],
  fromCards: ReadonlySet<string>,
): readonly ApiLink[] {
  const kept = links.filter((link) => link.type !== type || fromCards.has(link.id));
  const added = ids.filter((id) => !fromCards.has(id)).map((id) => ({ type, id }));
  return [...kept, ...added];
}

/** How many links the version has, as the API counts them (cards included, each once). */
export function linkCount(links: readonly ApiLink[], blocks: readonly EditBlock[]): number {
  const cards = cardLinks(blocks);
  const all = new Set(links.map((link) => `${link.type}:${link.id}`));
  for (const id of cards.product) all.add(`product:${id}`);
  for (const id of cards.seller) all.add(`seller:${id}`);
  return all.size;
}

/** Categories of the buyer site's tree; the tree is read only where the field shows. */
function CategoryLinks(field: Omit<Parameters<typeof SiteCategoryPickerField>[0], 'categories'>) {
  const categories = useSiteCategories();
  return <SiteCategoryPickerField {...field} categories={categories} />;
}

/**
 * The Links tab (spec section 6): what the post links to, picked with the shared pickers. These
 * links put the post under "From the blog" on product and brand pages. The products and seller of
 * the card blocks are linked by themselves and are not repeated here. A list the person cannot
 * read keeps its links as they are; page links are kept and picked in a later release.
 */
export function LinksTab({
  links,
  blocks,
  disabled,
  can,
  csrfToken,
  onChange,
}: {
  readonly links: readonly ApiLink[];
  readonly blocks: readonly EditBlock[];
  readonly disabled: boolean;
  /** The lists this session may read. */
  readonly can: Readonly<Record<PickedType, boolean>>;
  readonly csrfToken: string;
  readonly onChange: (links: readonly ApiLink[]) => void;
}) {
  const t = useTranslations('blog.editor.links');
  const cards = cardLinks(blocks);
  const fromCards = (type: PickedType): ReadonlySet<string> =>
    type === 'product' ? cards.product : type === 'seller' ? cards.seller : new Set();
  const idsOf = (type: PickedType) =>
    links
      .filter((link) => link.type === type && !fromCards(type).has(link.id))
      .map((link) => link.id);
  const count = linkCount(links, blocks);
  // A list may grow by what is left of the post's cap.
  const maxOf = (type: PickedType) => idsOf(type).length + Math.max(0, LIMITS.links - count);
  const set = (type: PickedType) => (ids: readonly string[]) =>
    onChange(withLinks(links, type, ids, fromCards(type)));
  const pages = links.filter((link) => link.type === 'page').length;
  const cardCount = cards.product.size + cards.seller.size;
  const field = (type: PickedType) => ({
    label: t(type === 'category' ? 'categories' : `${type}s`),
    ids: idsOf(type),
    max: maxOf(type),
    ordered: false,
    disabled,
    onChange: set(type),
  });

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-fg-muted">{t('intro')}</p>
      <p className="m-0 text-sm text-fg-muted" aria-live="polite">
        {t('count', { count, max: LIMITS.links })}
      </p>
      {cardCount > 0 ? (
        <p className="m-0 rounded-md bg-muted p-3 text-sm">
          {t('from-cards', { count: cardCount })}
        </p>
      ) : null}
      {PICKED.map((type) => {
        if (!can[type]) {
          return idsOf(type).length === 0 ? null : (
            <p key={type} className="m-0 text-sm text-fg-muted">
              {t(type === 'category' ? 'categories' : `${type}s`)}: {t('no-access')}
            </p>
          );
        }
        switch (type) {
          case 'product':
            return <ProductPickerField key={type} {...field(type)} />;
          case 'brand':
            return <ShowcaseBrandField key={type} {...field(type)} />;
          case 'seller':
            return <StorePickerField key={type} {...field(type)} csrfToken={csrfToken} />;
          case 'category':
            return <CategoryLinks key={type} {...field(type)} />;
        }
      })}
      {pages > 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('pages', { count: pages })}</p>
      ) : null}
    </div>
  );
}
