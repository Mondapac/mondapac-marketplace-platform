'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { OffersPricesAnswer } from '../catalog/offers-inline-logic.ts';
import { productThumbSrc } from '../catalog/product-thumb.ts';
import type { OfferListPage, OfferSellUnitsView } from '../catalog/types.ts';
import { inputOf } from '../price/money.ts';

const SEARCH_PAGE = 25;
/** One page of the Offers of the products a campaign names (at most 100 products). */
const LISTED_PAGE = 100;
const SEARCH_MAX = 100;

/** One size of an Offer that has a price: what the sample sale is worked out on. */
export interface PricedUnit {
  readonly variantId: string;
  readonly label: string;
  /** The price buyers pay now (a running special price first), as the text of the price field. */
  readonly price: string;
}

/**
 * The seller's own Offers on sale for the sample sale: a search of all of them, or, for a campaign
 * that names products, only the Offers on those (read once, then filtered in the list).
 */
export function useCampaignOffers(marketId: string, productIds: readonly string[] | null) {
  const [state, setState] = useState<{
    readonly kind: 'loading' | 'failed' | 'ready';
    readonly options: readonly SearchSelectOption[];
    readonly answers: string;
  }>({ kind: 'loading', options: [], answers: '' });
  const [query, setQuery] = useState('');
  const latest = useRef(0);

  const search = async (text: string) => {
    const ticket = ++latest.current;
    const q = text.trim().slice(0, SEARCH_MAX);
    setQuery(q);
    setState((current) => ({ ...current, kind: 'loading' }));
    const params = new URLSearchParams({
      page: '1',
      paging: 'prev-next',
      view: 'live',
      pageSize: String(productIds === null ? SEARCH_PAGE : LISTED_PAGE),
      ...(productIds === null ? {} : { productIds: productIds.join(',') }),
      ...(q === '' ? {} : { q }),
    });
    const result = await callApi<OfferListPage>('GET', `catalog/seller/offers?${params}`);
    if (ticket !== latest.current) return;
    setState({
      kind: result.ok ? 'ready' : 'failed',
      options: result.ok
        ? result.body.items.map(({ offerId, productId, product, sellerSku }) => ({
            value: offerId,
            label: product.name ?? product.productCode ?? sellerSku,
            description: sellerSku,
            image: productThumbSrc(marketId, { productId, ...product }),
          }))
        : [],
      answers: text.trim(),
    });
  };
  return { ...state, query, search };
}

/** The sizes of one Offer that are sold and have a price; null when they could not be read. */
export async function pricedUnitsOf(offerId: string): Promise<readonly PricedUnit[] | null> {
  const id = encodeURIComponent(offerId);
  const [units, prices] = await Promise.all([
    callApi<OfferSellUnitsView>('GET', `catalog/seller/offers/${id}/sell-units`),
    callApi<OffersPricesAnswer>('GET', `pricing/seller/offer-prices?offerIds=${id}`),
  ]);
  if (!units.ok || !prices.ok) return null;
  const priced = prices.body.offers.find((offer) => offer.offerId === offerId)?.variants ?? [];
  return units.body.units.flatMap((unit) => {
    const price = priced.find((variant) => variant.variantId === unit.variantId);
    const amount =
      price?.special?.state === 'running' ? price.special.amount : price?.inForce?.amount;
    if (!unit.selling || price?.retired === true || amount === undefined) return [];
    return [
      {
        variantId: unit.variantId,
        label: unit.label ?? unit.displaySku,
        price: inputOf(amount, prices.body.currency),
      },
    ];
  });
}
