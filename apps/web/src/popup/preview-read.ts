// The popup preview route's reads (popup upgrade PR 2.3). The admin's Preview window opens
// `/popup-preview?token=…&page=…&id=…`; this sends the one-time token to the API in a POST body
// (never in a URL the API logs) and gets the popup in the public shape. The token is spent by that
// read, so the answer is used for this render only and a reload shows "This preview has ended".
// Nothing here trusts the answer: the popup goes through the same parser as the public read.
import 'server-only';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { cache } from 'react';
import { apiGet, apiSendWith } from '../storefront/api.ts';
import { findProducts } from '../storefront/catalog.ts';
import { treeOf, UUID } from '../storefront/category-tree.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { isObject } from '../storefront/home-source.ts';
import { productHref } from '../storefront/links.ts';
import { productForMetadata } from '../storefront/product-route.ts';
import { wordOfferIn, type WordOffer } from './popup-offer-words.ts';
import { previewedPopupOf, type PopupSignUp, type PopupView } from './popup-answer.ts';

const TOKEN = /^mpu1_[A-Za-z0-9_-]{43}$/u;
const OFFERS = ['none', 'live', 'hidden', 'missing', 'unavailable'] as const;

/** How the popup's offer stands for buyers now; `hidden`: it exists and buyers cannot use it. */
export type PreviewOffer = (typeof OFFERS)[number];

/** A well-formed popup preview token, or null. */
export const popupPreviewToken = (value: unknown): string | null =>
  typeof value === 'string' && TOKEN.test(value) ? value : null;

export type PopupPreviewRead =
  | {
      readonly kind: 'popup';
      readonly popup: PopupView | PopupSignUp;
      readonly offer: PreviewOffer;
    }
  /** Malformed, unknown, spent or expired, or the admin no longer may: all alike. */
  | { readonly kind: 'ended' }
  | { readonly kind: 'failed' };

/** What an answer says, checked; `failed` for any shape that is not a preview. */
export function popupPreviewFrom(
  body: unknown,
  mediaOrigin: string | null,
  wordOffer?: WordOffer,
): PopupPreviewRead {
  if (!isObject(body)) return { kind: 'failed' };
  const popup = previewedPopupOf(body.popup, mediaOrigin, wordOffer);
  const offer = OFFERS.find((entry) => entry === body.offer);
  return popup === null || offer === undefined
    ? { kind: 'failed' }
    : { kind: 'popup', popup, offer };
}

/**
 * Spends the token and reads the popup, once per render (React's request cache). `language` and
 * `popupId` are the ones of the address (popup upgrade PR 4.3): they choose the words only, and the
 * API reads anything that is not one as English.
 */
export const readPopupPreview = cache(
  async (token: string, language?: string, popupId?: string): Promise<PopupPreviewRead> => {
    const config = storefrontApiConfig();
    const answer = await apiSendWith<unknown>(config, await headers(), 'storefront/popup-preview', {
      method: 'POST',
      body: {
        token,
        ...(language === undefined ? {} : { language }),
        ...(popupId === undefined ? {} : { popupId }),
      },
    });
    if (answer.kind === 'ok') {
      // The site around the popup is in this language too (the proxy's header, src/i18n/request.ts).
      const words = wordOfferIn(await getLocale(), await getTranslations('popup'));
      return popupPreviewFrom(answer.body, config?.imageOrigin ?? null, words);
    }
    // The API is off (sample mode): there is nothing to preview.
    if (answer.kind === 'off') return { kind: 'ended' };
    return answer.kind === 'failed' && answer.code === 'storefront.preview-invalid'
      ? { kind: 'ended' }
      : { kind: 'failed' };
  },
);

/** The page drawn behind the popup; `missing`: the one asked for is not there, so the home page. */
export type PreviewBackdrop =
  | { readonly kind: 'home'; readonly missing: boolean }
  | { readonly kind: 'category'; readonly slug: string }
  | { readonly kind: 'product'; readonly segment: string };

/**
 * The page the address asks for, read as any buyer would. Without an id, the first category or
 * product with something to show. Anything unknown is the home page: a preview always shows.
 */
export async function previewBackdrop(kind: unknown, id: unknown): Promise<PreviewBackdrop> {
  const named = typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : undefined;
  if (kind === 'category') {
    // Ids and slugs only: no language.
    const answer = await apiGet<unknown>('catalog/categories');
    const rows = (answer.kind === 'ok' ? treeOf(answer.body) : null) ?? [];
    const row =
      named === undefined
        ? (rows.find((r) => r.inMenu && r.hasLiveProducts === true) ?? rows.find((r) => r.inMenu))
        : rows.find((r) => r.id.toLowerCase() === named);
    return row === undefined
      ? { kind: 'home', missing: true }
      : { kind: 'category', slug: row.slug };
  }
  if (kind === 'product') {
    const wanted = named ?? (await firstProductId());
    const product = wanted === undefined ? undefined : await productForMetadata(wanted);
    if (product === undefined) return { kind: 'home', missing: true };
    // The page's own address, so its route draws it without a redirect.
    return {
      kind: 'product',
      segment: productHref(product.id, product.name).slice('/p/'.length),
    };
  }
  return { kind: 'home', missing: false };
}

async function firstProductId(): Promise<string | undefined> {
  try {
    return (await findProducts({ page: 1, pageSize: 1 })).items[0]?.id;
  } catch {
    return undefined;
  }
}
