'use client';

import { SegmentedControl, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PagePickerField, type LinkPage } from '../../shared/picker/page-picker-field.tsx';
import type { PickerReads } from '../../shared/picker/picker-lookup.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import {
  SiteCategoryPickerField,
  type SiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { ctaPathAllowed } from './popup-form.ts';

const KINDS = ['page', 'category', 'product', 'address'] as const;
type ButtonKind = (typeof KINDS)[number];

const CATEGORY = /^\/c\/([a-z0-9-]+)$/u;
const PRODUCT = /^\/p\/(?:[^/?#]*-)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu;
/** The home page, a fixed page, a help page or a landing page; a store or a search is an address. */
const PAGE = /^\/(?:(?:offers|express|certified|sellers|help|l)(?:\/[^?#]*)?)?$/u;

export function buttonKindOf(path: string): ButtonKind {
  if (CATEGORY.test(path)) return 'category';
  if (PRODUCT.test(path)) return 'product';
  return PAGE.test(path) ? 'page' : 'address';
}

/** The site's pages by their path, which is all a popup keeps of its button's page. */
const PAGES_BY_PATH: PickerReads<LinkPage> = {
  idOf: (page) => page.path,
  // One pick at most; the search also matches part of a path, and the exact one is among them.
  lookupPath: ([path = '']) =>
    `storefront/admin/link-pages?pageSize=50&q=${encodeURIComponent(path)}`,
  searchPath: (text) =>
    `storefront/admin/link-pages?pageSize=50${text === '' ? '' : `&q=${encodeURIComponent(text)}`}`,
};
const allowed = (page: LinkPage): boolean => ctaPathAllowed(page.path);

/**
 * What the button opens: a page, a category or a product picked by name, or a typed address of this
 * site (a store, a search). The form keeps only the path, so the kind is read back from it.
 * `label`: what opens it, when that is not the button.
 */
export function PopupButtonPath({
  label,
  path,
  error,
  categories,
  disabled,
  onChange,
}: {
  readonly label?: string;
  readonly path: string;
  readonly error: string | undefined;
  readonly categories: SiteCategories;
  readonly disabled: boolean;
  readonly onChange: (path: string) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const title = label ?? t('cta-path');
  const [asked, setAsked] = useState<ButtonKind | null>(null);
  const kind =
    asked === 'address' ? asked : path === '' ? (asked ?? 'page') : buttonKindOf(path.trim());
  const pick = (id: string | undefined) => ({
    label: t(`cta-one.${kind}`),
    ids: id === undefined ? [] : [id],
    max: 1,
    ordered: false,
    disabled,
    error,
  });
  const slug = CATEGORY.exec(path)?.[1];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-sm font-medium text-fg">{title}</span>
        <SegmentedControl
          label={title}
          value={kind}
          disabled={disabled}
          className="w-full flex-wrap [&>button]:flex-auto"
          options={KINDS.map((each) => ({ value: each, label: t(`cta-kind.${each}`) }))}
          onChange={(value) => {
            const next = KINDS.find((each) => each === value);
            if (next === undefined || next === kind) return;
            setAsked(next);
            // An address can start from the path as it is; the pickers start empty.
            if (next !== 'address') onChange('');
          }}
        />
      </div>
      {kind === 'page' ? (
        <PagePickerField
          {...pick(path === '' ? undefined : path)}
          reads={PAGES_BY_PATH}
          accepts={allowed}
          onChange={([next]) => onChange(next ?? '')}
        />
      ) : kind === 'category' ? (
        <SiteCategoryPickerField
          {...pick(
            slug === undefined
              ? undefined
              : (categories.rows.find((row) => row.slug === slug)?.id ?? slug),
          )}
          categories={categories}
          onChange={([next]) => {
            const row = next === undefined ? null : categories.rowOf(next);
            onChange(row === null ? '' : `/c/${row.slug}`);
          }}
        />
      ) : kind === 'product' ? (
        <ProductPickerField
          {...pick(PRODUCT.exec(path)?.[1]?.toLowerCase())}
          // The site adds the product's name to the address itself.
          onChange={([next]) => onChange(next === undefined ? '' : `/p/${next}`)}
        />
      ) : (
        <TextField
          label={t('cta-one.address')}
          value={path}
          autoComplete="off"
          spellCheck={false}
          error={error}
          help={t('cta-path-help')}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
