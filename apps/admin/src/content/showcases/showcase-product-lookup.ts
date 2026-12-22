'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { ProductRow, ProductsPage } from '../../catalog/products-types.ts';

/** What a picker shows of a product. */
export type PickedProduct = Pick<
  ProductRow,
  'productId' | 'productCode' | 'name' | 'primaryImageId' | 'status' | 'offerCount'
>;

/** The API's most ids in one lookup (one full page of the product list). */
const LOOKUP_CHUNK = 100;
/** How many products a search shows; the footer says when there are more. */
export const SEARCH_SIZE = 20;

/** The product's small photo through the panel's relay, or null when it has none. */
export const thumbOf = (product: PickedProduct): string | null =>
  product.primaryImageId === null
    ? null
    : `/api/catalog/admin/products/${product.productId}/images/${product.primaryImageId}/thumb`;

/**
 * The products behind `ids`: name, code, photo and state, from the product list's lookup by ids.
 * `remember` records rows the admin just saw (search results), so a product picked now needs no
 * lookup. `isMissing` tells an id the list does not hold (a discarded product); `retry` asks again
 * for the ids of a failed lookup.
 */
export function useProductLookup(ids: readonly string[]) {
  const [known, setKnown] = useState<ReadonlyMap<string, PickedProduct>>(new Map());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const failed = useRef(false);
  const asked = useRef(new Set<string>());
  const key = ids.join(',');
  const remember = (rows: readonly PickedProduct[]) =>
    setKnown((previous) => {
      const next = new Map(previous);
      for (const row of rows) next.set(row.productId, row);
      return next;
    });
  useEffect(() => {
    const wanted = ids.filter((id) => !known.has(id) && !asked.current.has(id));
    for (const id of wanted) asked.current.add(id);
    for (let start = 0; start < wanted.length; start += LOOKUP_CHUNK) {
      const chunk = wanted.slice(start, start + LOOKUP_CHUNK);
      void callApi<ProductsPage>(
        'GET',
        `catalog/admin/products?view=all&ids=${chunk.join(',')}&pageSize=${LOOKUP_CHUNK}`,
      ).then((result) => {
        if (result.ok) {
          const found = new Set(result.body.items.map((row) => row.productId));
          remember(result.body.items);
          setMissing((previous) => new Set([...previous, ...chunk.filter((id) => !found.has(id))]));
          return;
        }
        failed.current = true;
        for (const id of chunk) asked.current.delete(id);
      });
    }
    // `known` is read only to skip known ids; the lookup runs when the ids change.
  }, [key, attempt]);
  return {
    productOf: (id: string): PickedProduct | null => known.get(id) ?? null,
    isMissing: (id: string) => missing.has(id),
    remember,
    retry: () => {
      if (!failed.current) return;
      failed.current = false;
      setAttempt((n) => n + 1);
    },
  };
}

/** Products the picker offers: the text's matches, or the latest changed ones for no text. */
export function useProductSearch() {
  const [state, setState] = useState<{
    readonly kind: 'loading' | 'failed' | 'ready';
    readonly found: readonly PickedProduct[];
    readonly total: number | null;
    readonly more: boolean;
    /** The text `found` answers. */
    readonly answers: string;
  }>({ kind: 'loading', found: [], total: null, more: false, answers: '' });
  const [query, setQuery] = useState('');
  const latest = useRef(0);
  const search = async (text: string) => {
    const ticket = ++latest.current;
    const q = text.trim();
    setQuery(q);
    // The rows of the last search stay until the answer, so the list does not jump.
    setState((previous) => ({ ...previous, kind: 'loading' }));
    const result = await callApi<ProductsPage>(
      'GET',
      `catalog/admin/products?view=active${q === '' ? '&sort=updated&direction=desc' : `&q=${encodeURIComponent(q)}`}&pageSize=${SEARCH_SIZE}`,
    );
    if (ticket !== latest.current) return;
    if (!result.ok) {
      setState({ kind: 'failed', found: [], total: null, more: false, answers: q });
      return;
    }
    const { items, total, hasNext } = result.body;
    setState({
      kind: 'ready',
      found: items,
      answers: q,
      total,
      more: hasNext ?? (total !== null && total > items.length),
    });
  };
  return { ...state, query, search };
}
