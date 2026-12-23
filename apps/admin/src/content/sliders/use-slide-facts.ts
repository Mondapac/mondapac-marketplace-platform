'use client';

import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useRowLookup } from '../../shared/picker/picker-lookup.ts';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { storeNotShown, storeReads } from '../../shared/picker/store-picker-field.tsx';
import { shortId } from '../../shared/short-id.ts';
import type { MenuDocument, MenuTarget } from '../mega-menus/menu-types.ts';
import { useMenuFacts } from '../mega-menus/use-menu-facts.ts';
import { BRANDS } from '../showcases/showcase-brand-field.tsx';
import { sameTarget } from './slider-document.ts';
import type {
  Slide,
  SliderDocument,
  SliderGates,
  SlideLinkStatus,
  SliderView,
  SlideTarget,
} from './slider-types.ts';

export interface SlideFacts {
  /** The live name of what a slide opens, or a stand-in while it is not known. */
  readonly nameOf: (target: SlideTarget) => string;
  /** Whether buyers can open a slide's link now; null while (or because) the panel cannot tell. */
  readonly linkOf: (slide: Slide) => SlideLinkStatus | null;
  readonly categories: SiteCategories;
}

type MenuLike = Exclude<SlideTarget, { readonly kind: 'seller' | 'brand' }>;
const isMenuLike = (target: SlideTarget): target is MenuLike =>
  target.kind !== 'seller' && target.kind !== 'brand';

/** The links two editors share, in the shape the mega menu's facts read. */
const menuOf = (document: SliderDocument): MenuDocument => ({
  items: document.slides.flatMap(({ id, target }) =>
    target === null || !isMenuLike(target)
      ? []
      : [{ id, label: null, shown: true, target: target as MenuTarget, panel: null }],
  ),
});

/**
 * Names and live states of everything the slides open, read from their owners and never from the
 * document. A read that fails (no permission, no connection) leaves a stand-in name and the status
 * the API gave with the saved draft.
 */
export function useSlideFacts(
  document: SliderDocument,
  saved: SliderView,
  gates: SliderGates,
  csrfToken: string,
): SlideFacts {
  const t = useTranslations('picker');
  const savedMenu = useMemo(
    () => ({
      draft: { ...saved.draft, document: menuOf(saved.draft.document), changedBy: null },
      linkStatus: {},
    }),
    [saved],
  );
  const shared = useMenuFacts(menuOf(document), savedMenu, gates.canEdit);
  const idsOf = (kind: 'seller' | 'brand') => [
    ...new Set(document.slides.flatMap(({ target }) => (target?.kind === kind ? [target.id] : []))),
  ];
  const stores = useRowLookup(gates.canPickStores ? idsOf('seller') : [], storeReads(csrfToken));
  const brands = useRowLookup(gates.canPickBrands ? idsOf('brand') : [], BRANDS);

  /** What the API said of the saved draft, while the slide still opens the same thing. */
  const savedLinkOf = (slide: Slide): SlideLinkStatus | null => {
    const before = saved.draft.document.slides.find(({ id }) => id === slide.id);
    return before !== undefined && sameTarget(before.target, slide.target)
      ? (saved.slides[slide.id]?.link ?? null)
      : null;
  };

  return {
    categories: shared.categories,
    nameOf: (target) => {
      if (target.kind === 'seller') {
        return stores.rowOf(target.id)?.storeName ?? t('store.unnamed', { id: shortId(target.id) });
      }
      if (target.kind === 'brand') {
        return brands.rowOf(target.id)?.name ?? t('brand.unnamed', { id: shortId(target.id) });
      }
      return shared.of(target as MenuTarget).name;
    },
    linkOf: (slide) => {
      const { target } = slide;
      if (target === null) return null;
      if (target.kind === 'seller') {
        // The API knows more of a store than its place in the list (an open shop, say).
        const known = savedLinkOf(slide);
        if (known !== null && known !== 'unknown') return known;
        const row = stores.rowOf(target.id);
        if (row === null) return stores.isMissing(target.id) ? 'seller-not-live' : known;
        return storeNotShown(row) ? 'seller-not-live' : row.status === 'approved' ? 'live' : known;
      }
      if (target.kind === 'brand') {
        const row = brands.rowOf(target.id);
        if (row !== null) return row.status === 'active' ? 'live' : 'brand-not-live';
        return brands.isMissing(target.id) ? 'brand-not-live' : savedLinkOf(slide);
      }
      return shared.statusOf(slide.id, target as MenuTarget) ?? savedLinkOf(slide);
    },
  };
}
