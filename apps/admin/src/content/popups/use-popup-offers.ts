'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  POPUP_OFFERS_PATH,
  namesOffer,
  popupOfferKey,
  type PopupOfferChoices,
  type PopupOfferRef,
  type PopupOfferView,
} from './popup-types.ts';

type Views = Readonly<Record<string, PopupOfferView>>;

export interface PopupOffers {
  readonly kind: 'loading' | 'failed' | 'ready';
  /** Of the last answer; null until there is one. */
  readonly promotions: PopupOfferChoices['promotions'] | null;
  /** The platform offers found, the text they answer, and whether more match. */
  readonly platform: readonly PopupOfferView[];
  readonly answers: string;
  readonly more: boolean;
  /** How an offer stands, from the last read that named it; undefined: not asked or not answered. */
  readonly viewOf: (ref: PopupOfferRef) => PopupOfferView | undefined;
  readonly search: (text: string) => void;
  /** The last search again, with the chosen offer. */
  readonly retry: () => void;
}

/**
 * The offers a popup may advertise (`GET storefront/admin/popups/offers`), read when the editor
 * opens, for each search, and when an offer is chosen that no answer named yet. `known`: the
 * offers of the popup's versions as the page read them. Nothing is asked while `active` is false
 * (an admin who only reads popups may not call the route).
 */
export function usePopupOffers(
  active: boolean,
  chosen: PopupOfferRef | null,
  known: Views,
): PopupOffers {
  const [state, setState] = useState<{
    readonly kind: PopupOffers['kind'];
    readonly promotions: PopupOffers['promotions'];
    readonly platform: readonly PopupOfferView[];
    readonly answers: string;
    readonly more: boolean;
  }>({ kind: 'loading', promotions: null, platform: [], answers: '', more: false });
  const [seen, setSeen] = useState<Views>({});
  const latest = useRef(0);
  const text = useRef('');
  const chosenKey = chosen !== null && namesOffer(chosen) ? popupOfferKey(chosen) : '';
  const current = useRef(chosenKey);
  current.current = chosenKey;
  // The keys already asked for by name, so an offer is asked for once.
  const asked = useRef(new Set<string>());

  const load = useCallback(async (q: string) => {
    const ticket = ++latest.current;
    text.current = q;
    const offer = current.current;
    setState((previous) => ({ ...previous, kind: 'loading' }));
    if (offer !== '') asked.current.add(offer);
    const query = new URLSearchParams({
      ...(q === '' ? {} : { q }),
      ...(offer === '' ? {} : { offer }),
    }).toString();
    const result = await callApi<PopupOfferChoices>(
      'GET',
      query === '' ? POPUP_OFFERS_PATH : `${POPUP_OFFERS_PATH}?${query}`,
    );
    if (result.ok) {
      const { firstOrder, platform, chosen: named } = result.body;
      const views = [firstOrder, ...platform, ...(named === null ? [] : [named])];
      setSeen((previous) => ({
        ...previous,
        ...Object.fromEntries(views.map((view) => [popupOfferKey(view.ref), view])),
      }));
    } else if (offer !== '') asked.current.delete(offer);
    // A newer read is on its way: this one only taught how its offers stand.
    if (ticket !== latest.current) return;
    if (!result.ok || result.body.promotions === 'unavailable') {
      setState({
        kind: 'failed',
        promotions: result.ok ? 'unavailable' : null,
        platform: [],
        answers: q,
        more: false,
      });
      return;
    }
    const { promotions, platform, more } = result.body;
    setState({ kind: 'ready', promotions, platform, answers: q, more });
  }, []);

  useEffect(() => {
    if (active) void load('');
  }, [active, load]);
  // An offer chosen since (a product, whose picker reads the catalogue) is asked for by name.
  const missing = chosenKey !== '' && seen[chosenKey] === undefined;
  useEffect(() => {
    if (active && missing && !asked.current.has(chosenKey)) void load(text.current);
  }, [active, missing, chosenKey, load]);

  const search = useCallback((next: string) => void load(next.trim()), [load]);
  const retry = useCallback(() => void load(text.current), [load]);
  return {
    ...state,
    viewOf: (ref) => seen[popupOfferKey(ref)] ?? known[popupOfferKey(ref)],
    search,
    retry,
  };
}
