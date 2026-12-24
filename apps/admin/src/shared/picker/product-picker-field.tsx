'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ProductRow } from '../../catalog/products-types.ts';
import { shortId } from '../short-id.ts';
import { PickerField, serverOf, type PickerFieldProps } from './picker-field.tsx';
import {
  LOOKUP_CHUNK,
  SEARCH_SIZE,
  useRowSource,
  type PickerReads,
  type RowSource,
} from './picker-lookup.ts';

/** What the picker shows of a product. */
export type PickedProduct = Pick<
  ProductRow,
  'productId' | 'productCode' | 'name' | 'primaryImageId' | 'status' | 'offerCount'
>;

/** The admin Products list as a picker reads it. */
export const PRODUCTS: PickerReads<PickedProduct> = {
  idOf: (product) => product.productId,
  lookupPath: (ids) =>
    `catalog/admin/products?view=all&ids=${ids.join(',')}&pageSize=${LOOKUP_CHUNK}`,
  // The latest changed products while nothing is typed.
  searchPath: (text) =>
    `catalog/admin/products?view=active${
      text === '' ? '&sort=updated&direction=desc' : `&q=${encodeURIComponent(text)}`
    }&pageSize=${SEARCH_SIZE}`,
};

/** The product's small photo through the panel's relay, or null when it has none. */
export const thumbOf = (product: PickedProduct): string | null =>
  product.primaryImageId === null
    ? null
    : `/api/catalog/admin/products/${product.productId}/images/${product.primaryImageId}/thumb`;

/**
 * A list of products an admin picks by name: chosen products, pinned ones or excluded ones, with
 * their photos and why buyers do not see one now. See {@link PickerField}.
 */
export function ProductPickerField(field: Omit<ProductRowsPickerProps, 'rows'>) {
  return <ProductRowsPickerField {...field} rows={useRowSource(field.ids, PRODUCTS)} />;
}

type ProductRowsPickerProps = Omit<PickerFieldProps, 'kind' | 'source'> & {
  /** The products as the caller reads them (`useRowSource(ids, PRODUCTS)`), to name them itself too. */
  readonly rows: RowSource<PickedProduct>;
  /** Products never offered as a pick (the product a related list belongs to). */
  readonly excludeIds?: readonly string[];
  /** Names the caller already holds, shown until (or without) the field's own lookup. */
  readonly knownNameOf?: (id: string) => string | null;
};

/** {@link ProductPickerField} for a caller that holds the rows. */
export function ProductRowsPickerField({
  rows,
  excludeIds = [],
  knownNameOf,
  ...field
}: ProductRowsPickerProps) {
  const t = useTranslations('picker');

  const noteOf = (product: PickedProduct): string | undefined =>
    product.status !== 'published' || product.name === null
      ? t('not-shown')
      : product.offerCount === 0
        ? t('no-seller')
        : undefined;
  const optionOf = (id: string, product = rows.rowOf(id)): SearchSelectOption => {
    if (product === null) {
      return {
        value: id,
        label: knownNameOf?.(id) ?? t('product.unnamed', { id: shortId(id) }),
        image: null,
        ...(rows.isMissing(id) ? { note: t('not-shown') } : {}),
      };
    }
    const note = noteOf(product);
    return {
      value: id,
      label: product.name ?? product.productCode,
      description: product.productCode,
      image: thumbOf(product),
      ...(note === undefined ? {} : { note }),
    };
  };

  return (
    <PickerField
      {...field}
      kind="product"
      source={{
        optionOf: (id) => optionOf(id),
        offered: rows.search.found
          .filter((product) => !excludeIds.includes(product.productId))
          .map((product) => optionOf(product.productId, product)),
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
