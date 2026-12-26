'use client';

import { useLocale, useTranslations } from 'next-intl';
import { andText, partsText } from '../../shared/intl.ts';
import { shortId } from '../../shared/short-id.ts';
import { isOldArea } from '../../shared/picker/service-area-picker-field.tsx';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { areaCodes, type PopupFormState } from './popup-form.ts';
import { pagesView } from './popup-pages.ts';

/**
 * One sentence that says where buyers see the popup, or why they do not see it as it is aimed now
 * (popup upgrade Y4).
 */
export function PopupWhereSummary({
  form,
  categories,
  productNameOf,
  storeNameOf,
  landingNameOf,
}: {
  readonly form: Pick<PopupFormState, 'pages' | 'devices' | 'areas' | 'layout' | 'holdoutPercent'>;
  readonly categories: SiteCategories;
  /** A product's name; null while it is not known. */
  readonly productNameOf: (id: string) => string | null;
  /** The same for a store and a landing page. */
  readonly storeNameOf: (id: string) => string | null;
  readonly landingNameOf: (id: string) => string | null;
}) {
  const t = useTranslations('content.popups.editor.summary');
  const tpicker = useTranslations('picker');
  const locale = useLocale();
  const view = pagesView(form.pages);
  const aimed = areaCodes(form.areas);
  // An area in the old form holds no buyer: it does not count, and alone it hides the popup.
  const areas = aimed.filter((code) => !isOldArea(code)).length;

  const categoryOf = (id: string): string => {
    const row = categories.rowOf(id);
    return row === null
      ? tpicker('category.unnamed', { id: shortId(id) })
      : partsText([...categories.pathOf(id), row.name], locale, ' › ');
  };
  const parts = view.every
    ? [
        t('page.home'),
        t('page.every-category'),
        t('page.every-product'),
        t('page.every-store'),
        t('page.every-landing'),
      ]
    : [
        ...(view.whole.includes('home') ? [t('page.home')] : []),
        // Every page of a kind covers the single ones.
        ...(view.whole.includes('category')
          ? [t('page.every-category')]
          : view.categories.map((row) =>
              t(row.includeSubcategories ? 'page.category-below' : 'page.category', {
                name: categoryOf(row.scopeId),
              }),
            )),
        ...(view.whole.includes('product')
          ? [t('page.every-product')]
          : view.products.map((row) =>
              t('page.product', {
                name:
                  productNameOf(row.scopeId) ??
                  tpicker('product.unnamed', { id: shortId(row.scopeId) }),
              }),
            )),
        ...view.sellers.map((row) =>
          t('page.store', {
            name:
              storeNameOf(row.scopeId) ?? tpicker('store.unnamed', { id: shortId(row.scopeId) }),
          }),
        ),
        ...view.landings.map((row) =>
          t('page.landing', { name: landingNameOf(row.scopeId) ?? shortId(row.scopeId) }),
        ),
      ];

  const hidden =
    parts.length === 0 ? t('none') : aimed.length > 0 && areas === 0 ? t('old-areas') : null;
  return (
    <p
      data-where-summary
      className={`m-0 rounded-md bg-muted p-3 text-sm break-words ${
        hidden === null ? 'text-fg' : 'text-attention-fg'
      }`}
    >
      {hidden ??
        t('shown', {
          pages: andText(parts, locale),
          devices: t(`devices.${form.devices}`),
          areas: t('areas', { count: areas }),
        })}
      {hidden === null && form.layout === 'sign-up'
        ? ` ${t('guests', { percent: Number(form.holdoutPercent) || 0 })}`
        : null}
    </p>
  );
}
