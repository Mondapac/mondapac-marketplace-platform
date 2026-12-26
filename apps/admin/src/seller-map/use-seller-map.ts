'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { COUNTRY, fittingPlace, mapAddressOf, mapHref, samePlace, type MapPlace } from './place.ts';
import {
  MAP_POSTCODE_PATH,
  MAP_TOTALS_PATH,
  type MapTotals,
  type OpenedPostcode,
} from './types.ts';

/** What stands in the way of the whole page. */
export type MapFailure = 'denied' | 'no-map' | 'unavailable';
export type PostcodeAt = { readonly postcode: string } | { readonly sellerId: string };
/** Why nothing was opened: `not-found` no such postcode, `not-on-map` a store without one here. */
export type OpenOutcome = 'opened' | 'not-found' | 'not-on-map' | 'denied' | 'failed' | 'stale';

const failureOf = ({ status, code }: ApiFailure): MapFailure =>
  status === 403 ? 'denied' : code === 'seller-map.not-available' ? 'no-map' : 'unavailable';

/** This page's mark on a history entry that shows an opened postcode: a number, never the postcode. */
const MARK = 'mpSellerMapPostcode';
const markOf = (state: unknown): number | null => {
  const mark = (state as Record<string, unknown> | null)?.[MARK];
  return typeof mark === 'number' ? mark : null;
};

interface Loaded {
  readonly key: string;
  readonly totals: MapTotals;
}

/**
 * The level the map shows, its figures and the opened postcode. The level and the activity are in the
 * address, one history entry each, so Back goes one level up; a postcode has an entry too, and is
 * in this page's memory only.
 */
export function useSellerMap(csrfToken: string, period: KpiSelection, enabled: boolean) {
  const [place, setPlace] = useState<MapPlace | null>(null);
  const [activityId, setActivity] = useState<string | null>(null);
  /** False until the address was read, which only the browser has. */
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ key: string; reason: MapFailure } | null>(null);
  const [opened, setOpened] = useState<OpenedPostcode | null>(null);
  const [openedStale, setOpenedStale] = useState(false);
  const marks = useRef(new Map<number, string>());
  const openCall = useRef(0);

  const periodKey = JSON.stringify(period);
  const days = useCallback(
    (): object => JSON.parse(periodKey.replace('"id"', '"period"')) as object,
    [periodKey],
  );
  const keyOf = useCallback(
    (at: MapPlace | null) => JSON.stringify([at, activityId, periodKey, attempt]),
    [activityId, periodKey, attempt],
  );
  const key = keyOf(place);

  const readAddress = useCallback(() => {
    const address = mapAddressOf(new URLSearchParams(window.location.search));
    setPlace((known) =>
      known !== null && address.place !== null && samePlace(known, address.place)
        ? known
        : address.place,
    );
    setActivity(address.activityId);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || !enabled || loaded?.key === key) return undefined;
    let current = true;
    const ask = (at: MapPlace) =>
      callApi<MapTotals>(
        'POST',
        MAP_TOTALS_PATH,
        {
          ...days(),
          ...(at.region === null ? {} : { region: at.region }),
          ...(at.area === null ? {} : { area: at.area }),
          ...(activityId === null ? {} : { activityId }),
        },
        csrfToken,
      );
    const load = async () => {
      let at = place ?? COUNTRY;
      const first = await ask(at);
      if (!current) return;
      if (!first.ok) {
        const { status, details } = first.failure;
        const unknownPlace =
          status === 400 &&
          details?.fields?.some(({ path }) => path === 'region' || path === 'area') === true;
        if (unknownPlace && !samePlace(at, COUNTRY)) {
          // An old link to a level that is gone.
          window.history.replaceState(null, '', mapHref(COUNTRY, activityId, period));
          setPlace(COUNTRY);
        } else setFailure({ key, reason: failureOf(first.failure) });
        return;
      }
      let totals = first.body;
      // Without a level in the address: down to the only one that has sellers.
      for (let next = place === null ? fittingPlace(totals) : null; next !== null;) {
        const deeper = await ask(next);
        if (!current) return;
        if (!deeper.ok) break;
        at = next;
        totals = deeper.body;
        next = fittingPlace(totals);
      }
      if (place === null) {
        window.history.replaceState(null, '', mapHref(at, activityId, period));
        setPlace(at);
      }
      setFailure(null);
      setLoaded({ key: keyOf(at), totals });
    };
    void load();
    return () => {
      current = false;
    };
    // `period` is named by its key.
  }, [ready, enabled, key, loaded?.key]);

  const read = useCallback(
    async (at: PostcodeAt, page = 1) => {
      const call = (openCall.current += 1);
      const result = await callApi<OpenedPostcode>(
        'POST',
        MAP_POSTCODE_PATH,
        { ...at, ...days(), page, ...(activityId === null ? {} : { activityId }) },
        csrfToken,
      );
      return call === openCall.current ? result : null;
    },
    [activityId, csrfToken, days],
  );

  /** Goes to a level: a new history entry. */
  const go = useCallback(
    (next: MapPlace) => {
      openCall.current += 1;
      setOpened(null);
      if (place !== null && samePlace(place, next)) return;
      window.history.pushState(null, '', mapHref(next, activityId, period));
      setPlace(next);
    },
    [place, activityId, period],
  );

  const open = useCallback(
    async (at: PostcodeAt): Promise<OpenOutcome> => {
      const result = await read(at);
      if (result === null) return 'stale';
      if (!result.ok) {
        const { status, details } = result.failure;
        if (status === 403) return 'denied';
        if (status !== 400) return 'failed';
        return details?.fields?.some(({ path }) => path === 'sellerId') === true
          ? 'not-on-map'
          : 'not-found';
      }
      const { body } = result;
      const { approved, waiting, suspended } = body.total.counts;
      if (!body.hasShape && approved + waiting + suspended === 0) return 'not-found';
      const home: MapPlace = { region: body.region?.code ?? null, area: body.area?.code ?? null };
      const inside = place !== null && samePlace(place, home);
      if (!inside) {
        window.history.pushState(null, '', mapHref(home, activityId, period));
        setPlace(home);
      }
      const mark = marks.current.size + 1;
      marks.current.set(mark, body.postcode);
      const entry = { [MARK]: mark };
      const href = mapHref(home, activityId, period);
      if (markOf(window.history.state) === null) window.history.pushState(entry, '', href);
      else window.history.replaceState(entry, '', href);
      setOpened(body);
      return 'opened';
    },
    [read, place, activityId, period],
  );

  const closeOpened = useCallback(() => {
    openCall.current += 1;
    setOpened(null);
    if (markOf(window.history.state) !== null) window.history.back();
  }, []);

  /** Another page of the opened postcode's sellers, or the same again. */
  const turnTo = useCallback(
    async (page: number): Promise<boolean> => {
      if (opened === null) return false;
      const result = await read({ postcode: opened.postcode }, page);
      if (result === null) return true;
      if (result.ok) setOpened(result.body);
      return result.ok;
    },
    [opened, read],
  );

  const chooseActivity = useCallback(
    (next: string | null) => {
      window.history.replaceState(window.history.state, '', mapHref(place, next, period));
      setActivity(next);
    },
    [place, period],
  );

  useEffect(() => {
    readAddress();
    const back = (event: PopStateEvent) => {
      readAddress();
      const mark = markOf(event.state);
      const postcode = mark === null ? undefined : marks.current.get(mark);
      openCall.current += 1;
      if (postcode === undefined) setOpened(null);
      else {
        void read({ postcode }).then((result) => {
          if (result?.ok === true) setOpened(result.body);
        });
      }
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [readAddress, read]);

  // Another period or activity: the opened postcode is read again for it.
  const readFor = useRef(`${periodKey}|${activityId}`);
  useEffect(() => {
    const now = `${periodKey}|${activityId}`;
    if (readFor.current === now) return;
    readFor.current = now;
    if (opened === null) return;
    setOpenedStale(true);
    void turnTo(1).then((ok) => {
      setOpenedStale(false);
      // Never figures of other days under the new period.
      if (!ok) setOpened(null);
    });
  }, [periodKey, activityId, opened, turnTo]);

  const failed = failure !== null && failure.key === key ? failure.reason : null;
  return {
    place,
    activityId,
    totals: loaded?.totals ?? null,
    busy: enabled && failed === null && loaded?.key !== key,
    failure: failed,
    opened,
    openedStale,
    go,
    open,
    closeOpened,
    turnTo,
    chooseActivity,
    retry: () => setAttempt((count) => count + 1),
  };
}
