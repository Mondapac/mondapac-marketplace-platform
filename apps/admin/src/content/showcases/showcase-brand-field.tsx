'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { API_BRANDS, previewUrl, type BrandRow } from '../../brands/types.ts';
import { shortId } from '../../shared/short-id.ts';
import { PickerField, serverOf, type PickerFieldProps } from '../../shared/picker/picker-field.tsx';
import {
  LOOKUP_CHUNK,
  SEARCH_SIZE,
  useRowSource,
  type PickerPaths,
} from '../../shared/picker/picker-lookup.ts';

/** What the picker shows of a brand; `productCount` counts its published products. */
export type PickedBrand = Pick<BrandRow, 'id' | 'name' | 'status' | 'logoImageId'> & {
  readonly productCount: number;
};

export const BRANDS: PickerPaths<PickedBrand> = {
  idOf: (brand) => brand.id,
  lookupPath: (ids) => `${API_BRANDS}?ids=${ids.join(',')}&pageSize=${LOOKUP_CHUNK}`,
  // By name while nothing is typed. Buyers see active brands only.
  searchPath: (text) =>
    `${API_BRANDS}?status=active${
      text === '' ? '' : `&q=${encodeURIComponent(text)}`
    }&pageSize=${SEARCH_SIZE}`,
};

/**
 * Brands an admin picks by name, with their logos: the chosen brands of a brand showcase, or (with
 * `max` 1) the one brand its products come from. With `counts` each brand says how many published
 * products it has. See {@link PickerField}.
 */
export function ShowcaseBrandField({
  counts = false,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & { readonly counts?: boolean }) {
  const t = useTranslations('picker');
  // The fixed choices are no brands: they are not looked up.
  const fixed = field.fixed?.options ?? [];
  const brandIds = field.ids.filter((id) => !fixed.some((option) => option.value === id));
  const rows = useRowSource(brandIds, BRANDS);

  const optionOf = (id: string, brand = rows.rowOf(id)): SearchSelectOption => {
    const note =
      brand === null
        ? rows.isMissing(id)
          ? t('not-shown')
          : undefined
        : brand.status !== 'active'
          ? t('not-shown')
          : brand.productCount === 0
            ? t('no-products')
            : undefined;
    return {
      value: id,
      label: brand?.name ?? t('brand.unnamed', { id: shortId(id) }),
      image: brand?.logoImageId == null ? null : previewUrl('logo', brand.logoImageId),
      imageFit: 'contain',
      ...(counts && brand !== null && brand.productCount > 0
        ? { description: t('brand.published', { count: brand.productCount }) }
        : {}),
      ...(note === undefined ? {} : { note }),
    };
  };

  return (
    <PickerField
      {...field}
      kind="brand"
      source={{
        optionOf: (id) => optionOf(id),
        offered: rows.search.found.map((brand) => optionOf(brand.id, brand)),
        loading: rows.search.kind === 'loading',
        failed:
          rows.search.kind === 'failed'
            ? { text: t('search-failed'), onRetry: () => rows.onSearch(rows.search.query) }
            : undefined,
        server: serverOf(rows),
      }}
    />
  );
}
