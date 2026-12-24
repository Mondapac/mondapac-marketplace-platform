'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { productThumbSrc } from '../catalog/product-thumb.ts';
import type { OfferListPage, OfferListRow } from '../catalog/types.ts';

/** Ids in one lookup; a product can have more than one Offer, so far fewer than a page of rows. */
const LOOKUP_CHUNK = 25;
const LOOKUP_PAGE = 100;
const SEARCH_PAGE = 25;
const SEARCH_MAX = 100;

function offersPath(query: Readonly<Record<string, string>>): string {
  const params = new URLSearchParams({ page: '1', paging: 'prev-next', ...query });
  return `catalog/seller/offers?${params.toString()}`;
}

/** One option for each product of these Offers (a product the seller offers twice shows once). */
function productsOf(
  rows: readonly OfferListRow[],
  marketId: string,
): ReadonlyMap<string, SearchSelectOption> {
  const found = new Map<string, SearchSelectOption>();
  for (const { productId, product, sellerSku } of rows) {
    if (found.has(productId)) continue;
    found.set(productId, {
      value: productId,
      label: product.name ?? product.productCode ?? sellerSku,
      description: sellerSku,
      image: productThumbSrc(marketId, { productId, ...product }),
    });
  }
  return found;
}

/**
 * The products behind `ids`, by name. An id the seller has no Offer on any more is in `missing`;
 * `failed` says that the names could not be read, and `retry` asks again.
 */
export function useOwnProductNames(ids: readonly string[], marketId: string, enabled: boolean) {
  const [known, setKnown] = useState<ReadonlyMap<string, SearchSelectOption>>(new Map());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(new Set<string>());
  const remember = (found: ReadonlyMap<string, SearchSelectOption>) =>
    setKnown((current) => new Map([...current, ...found]));

  const key = ids.join(',');
  useEffect(() => {
    if (!enabled) return;
    const wanted = ids.filter((id) => !known.has(id) && !asked.current.has(id));
    for (let start = 0; start < wanted.length; start += LOOKUP_CHUNK) {
      const chunk = wanted.slice(start, start + LOOKUP_CHUNK);
      for (const id of chunk) asked.current.add(id);
      const path = offersPath({
        view: 'all',
        productIds: chunk.join(','),
        pageSize: String(LOOKUP_PAGE),
      });
      void callApi<OfferListPage>('GET', path).then((result) => {
        if (!result.ok) {
          for (const id of chunk) asked.current.delete(id);
          setFailed(true);
          return;
        }
        const found = productsOf(result.body.items, marketId);
        remember(found);
        setMissing((current) => new Set([...current, ...chunk.filter((id) => !found.has(id))]));
      });
    }
    // `known` is read only to skip known ids; the lookup runs when the ids change.
  }, [key, attempt, enabled, marketId]);

  return {
    known,
    missing,
    failed,
    remember,
    retry: () => {
      setFailed(false);
      setAttempt((count) => count + 1);
    },
  };
}

/** The seller's products on sale that match a text: what the picker of the form offers. */
export function useOwnProductSearch(marketId: string) {
  const [state, setState] = useState<{
    readonly kind: 'loading' | 'failed' | 'ready';
    readonly found: ReadonlyMap<string, SearchSelectOption>;
    readonly more: boolean;
    /** The text `found` answers. */
    readonly answers: string;
  }>({ kind: 'loading', found: new Map(), more: false, answers: '' });
  const [query, setQuery] = useState('');
  const latest = useRef(0);

  const search = async (text: string) => {
    const ticket = ++latest.current;
    const q = text.trim().slice(0, SEARCH_MAX);
    setQuery(q);
    // The rows of the last search stay until the answer, so the list does not jump.
    setState((current) => ({ ...current, kind: 'loading' }));
    const path = offersPath({
      view: 'live',
      pageSize: String(SEARCH_PAGE),
      ...(q === '' ? {} : { q }),
    });
    const result = await callApi<OfferListPage>('GET', path);
    if (ticket !== latest.current) return;
    setState(
      result.ok
        ? {
            kind: 'ready',
            found: productsOf(result.body.items, marketId),
            more: result.body.hasNext,
            answers: text.trim(),
          }
        : { kind: 'failed', found: new Map(), more: false, answers: text.trim() },
    );
  };
  return { ...state, query, search };
}
