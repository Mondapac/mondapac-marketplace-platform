'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { ShowcaseBrandField } from '../content/showcases/showcase-brand-field.tsx';
import {
  BRAND_STATES,
  PHOTO_FILTERS,
  SCOPES,
  STATUSES,
  TAX_FILTERS,
  type BrandState,
  type CategoryTree,
  type Filters,
  type PhotoFilter,
  type Scope,
  type Status,
  type TaxFilter,
} from './products-types.ts';

/** The panel's fields; `brand` stands for the three brand filters, of which one holds at a time. */
const PANEL_FIELDS = ['status', 'scope', 'categoryId', 'photo', 'tax', 'brand'] as const;

/** The value of the Brand field: a brand id, `state:none`, `state:unlinked` or `name:<key>`. */
const STATE = 'state:';
const NAME = 'name:';
function brandValue(filters: Filters): string | undefined {
  if (filters.brandId !== undefined) return filters.brandId;
  if (filters.brandTextKey !== undefined) return `${NAME}${filters.brandTextKey}`;
  return filters.brandState === undefined ? undefined : `${STATE}${filters.brandState}`;
}
function brandFilter(value: string): Pick<Filters, 'brandId' | 'brandState' | 'brandTextKey'> {
  if (value.startsWith(NAME)) return { brandTextKey: value.slice(NAME.length) };
  if (value.startsWith(STATE)) return { brandState: value.slice(STATE.length) as BrandState };
  return { brandId: value };
}

/**
 * The filter builder (Figma "Filter panel"): one row per condition (field, "is", value), Add
 * condition, Cancel and Apply. Every condition must hold. The category field is absent when the
 * tree did not load. The Brand field is the shared brand picker with the products that have no brand
 * as fixed choices under the results; a session that may not read brands gets the fixed choices
 * only. The builder is the shared list filter of `@mondapac/ui`; this gives it the
 * admin's fields and words.
 */
export function ProductsFilterPanel({
  filters,
  categories,
  brandLabel,
  canReadBrands,
  onBrandNamed,
  onApply,
  close,
}: {
  readonly filters: Filters;
  readonly categories: CategoryTree['categories'];
  /** The brand or unlinked name filtered by now, in words; null when none is. */
  readonly brandLabel: string | null;
  readonly canReadBrands: boolean;
  /** The name of a brand just picked, for the chip. */
  readonly onBrandNamed: (id: string, name: string) => void;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('catalog.products.filter');
  const ts = useTranslations('catalog.products');
  const { brandId, brandTextKey } = filters;
  // An unlinked name comes from its row's link: it is offered while it is the filter.
  const withoutBrand = useMemo(
    () => ({
      label: ts('brand.without'),
      options: [
        ...(brandTextKey === undefined || brandLabel === null
          ? []
          : [{ value: `${NAME}${brandTextKey}`, label: brandLabel }]),
        ...BRAND_STATES.map((state) => ({
          value: `${STATE}${state}`,
          label: ts(`brand.option.${state}`),
        })),
      ],
    }),
    [ts, brandTextKey, brandLabel],
  );
  const options = (field: (typeof PANEL_FIELDS)[number]): ListFilterField['options'] => {
    if (field === 'status') {
      return STATUSES.map((value) => ({ value, label: ts(`status.${value}`) }));
    }
    if (field === 'scope') return SCOPES.map((value) => ({ value, label: ts(`scope.${value}`) }));
    if (field === 'photo') {
      return PHOTO_FILTERS.map((value) => ({ value, label: ts(`photo.${value}`) }));
    }
    if (field === 'tax') {
      return TAX_FILTERS.map((value) => ({ value, label: ts(`tax.${value}`) }));
    }
    if (field === 'brand') {
      return [
        ...(brandId === undefined || brandLabel === null
          ? []
          : [{ value: brandId, label: brandLabel }]),
        ...withoutBrand.options,
      ];
    }
    return categories.map((category) => ({
      value: category.id,
      label: `${'– '.repeat(category.depth)}${category.name}`,
    }));
  };
  const fields: ListFilterField[] = PANEL_FIELDS.filter(
    (field) => field !== 'categoryId' || categories.length > 0,
  ).map((field) => ({
    id: field,
    label: t(`name.${field === 'brand' ? 'brandId' : field}`),
    options: options(field),
    ...(field === 'brand' && canReadBrands
      ? {
          control: ({ label, value, onChange }) => (
            <ShowcaseBrandField
              label={label}
              ids={value === '' ? [] : [value]}
              max={1}
              ordered={false}
              disabled={false}
              counts
              fixed={withoutBrand}
              onChange={([picked], nameOf) => {
                if (picked !== undefined && brandFilter(picked).brandId !== undefined) {
                  onBrandNamed(picked, nameOf(picked));
                }
                onChange(picked ?? '');
              }}
            />
          ),
        }
      : {}),
  }));
  const { status, scope, categoryId, photo, tax } = filters;
  const brand = brandValue(filters);
  return (
    <ListFilterPanel
      fields={fields}
      values={Object.fromEntries(
        Object.entries({ status, scope, categoryId, photo, tax, brand }).flatMap(
          ([field, value]) => (value === undefined ? [] : [[field, value]]),
        ),
      )}
      labels={{
        title: t('title'),
        matchAll: t('match-all'),
        field: t('field'),
        fieldPlaceholder: t('field-placeholder'),
        is: t('is'),
        value: t('value'),
        valuePlaceholder: t('value-placeholder'),
        remove: t('remove'),
        add: t('add'),
        cancel: t('cancel'),
        apply: t('apply'),
      }}
      onApply={(values) => {
        const next: {
          status?: Status;
          scope?: Scope;
          categoryId?: string;
          photo?: PhotoFilter;
          tax?: TaxFilter;
        } = {};
        if (values['status'] !== undefined) next.status = values['status'] as Status;
        if (values['scope'] !== undefined) next.scope = values['scope'] as Scope;
        if (values['categoryId'] !== undefined) next.categoryId = values['categoryId'];
        if (values['photo'] !== undefined) next.photo = values['photo'] as PhotoFilter;
        if (values['tax'] !== undefined) next.tax = values['tax'] as TaxFilter;
        const picked = values['brand'];
        onApply(picked === undefined ? next : { ...next, ...brandFilter(picked) });
      }}
      close={close}
    />
  );
}
