'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { COUNTRY, fittingPlace, mapAddressOf, mapHref, samePlace, type MapPlace } from './place.ts';
import {
  sellersOf,
  MAP_POSTCODE_PATH,
  MAP_TOTALS_PATH,
  type MapTotals,
  type OpenedPostcode,
} from './types.ts';

/** What stands in the way of the whole page. */
export type MapFailure = 'denied' | 'no-map' | 'unavailable';
export type PostcodeAt = { readonly postcode: string } | { readonly sellerId: string };
/**
 * Why nothing was opened: `not-found` no such postcode, `no-match` nobody there of the chosen
 * activity, `not-on-map` a store without a postcode here.
 */
export type OpenOutcome =
  'opened' | 'no-match' | 'not-found' | 'not-on-map' | 'denied' | 'failed' | 'stale';

/** What narrows the figures; a new object each time one of them changes. */
interface Asked {
  readonly period: KpiSelection;
  readonly activityId: string | null;
}

const askedNow = ({ period, activityId }: Asked): string => JSON.stringify([period, activityId]);

const failureOf = ({ status, code }: ApiFailure): MapFailure =>
  status === 403 ? 'denied' : code === 'seller-map.not-available' ? 'no-map' : 'unavailable';

/**
 * This page's mark on a history entry that shows an opened postcode: a name made up here, never the
 * postcode. An entry of an earlier load of the page has a mark nobody knows any more: it opens nothing.
 */
const MARK = 'mpSellerMapPostcode';
const markOf = (state: unknown): string | null => {
  const mark = (state as Record<string, unknown> | null)?.[MARK];
  return typeof mark === 'string' ? mark : null;
};

interface Loaded {
  readonly key: string;
  /** What the figures were read for: their links say the same. */
  readonly asked: Asked;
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
  /** The activity the opened postcode was read for. */
  const [openedActivity, setOpenedActivity] = useState<string | null>(null);
  const [openedStale, setOpenedStale] = useState(false);
  const marks = useRef(new Map<string, string>());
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

  // What the page asks for now, for an answer that comes after it changed.
  const asked = useRef<Asked>({ period, activityId });
  const readAddress = useCallback(() => {
    const address = mapAddressOf(new URLSearchParams(window.location.search));
    setPlace((known) =>
      known !== null && address.place !== null && samePlace(known, address.place)
        ? known
        : address.place,
    );
    setActivity(address.activityId);
    // Now, not with the next render: a Back that opens a postcode asks for it at once.
    asked.current = { ...asked.current, activityId: address.activityId };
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
      setLoaded({ key: keyOf(at), asked: { period, activityId }, totals });
    };
    void load();
    return () => {
      current = false;
    };
    // `period` is named by its key.
  }, [ready, enabled, key, loaded?.key]);

  const placeNow = useRef(place);
  useLayoutEffect(() => {
    asked.current = { period, activityId };
    // `period` is named by its key.
  }, [periodKey, activityId]);
  useLayoutEffect(() => {
    placeNow.current = place;
  }, [place]);
  const hrefNow = useCallback(
    (at: MapPlace | null) => mapHref(at, asked.current.activityId, asked.current.period),
    [],
  );

  const show = useCallback((body: OpenedPostcode | null) => {
    setOpened(body);
    // An answer is shown only while it is the one asked for.
    setOpenedActivity(asked.current.activityId);
    setOpenedStale(false);
  }, []);
  /** The call that is still on its way: it follows a change of the period or activity itself. */
  const reading = useRef<number | null>(null);

  /** One postcode for the period and activity in force when it is answered; null once overtaken. */
  const read = useCallback(
    async (at: PostcodeAt, page = 1) => {
      const call = (openCall.current += 1);
      reading.current = call;
      const first = askedNow(asked.current);
      for (let wanted = page; ; wanted = 1) {
        const { current: now } = asked;
        const { id, ...range } = now.period;
        const result = await callApi<OpenedPostcode>(
          'POST',
          MAP_POSTCODE_PATH,
          {
            ...at,
            period: id,
            ...range,
            page: wanted,
            ...(now.activityId === null ? {} : { activityId: now.activityId }),
          },
          csrfToken,
        );
        if (call !== openCall.current) return null;
        if (askedNow(now) !== askedNow(asked.current)) continue;
        reading.current = null;
        // Never figures of other days under the new period.
        if (!result.ok && askedNow(now) !== first) show(null);
        return result;
      }
    },
    [csrfToken, show],
  );

  /** Goes to a level: a new history entry. */
  const go = useCallback(
    (next: MapPlace) => {
      openCall.current += 1;
      show(null);
      if (placeNow.current !== null && samePlace(placeNow.current, next)) return;
      window.history.pushState(null, '', hrefNow(next));
      setPlace(next);
    },
    [hrefNow, show],
  );

  const open = useCallback(
    async (at: PostcodeAt): Promise<OpenOutcome> => {
      const before = askedNow(asked.current);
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
      if (!body.hasShape && sellersOf(body.total.counts) === 0) {
        // The postcode that was open waited for this answer: never its figures of other days.
        if (askedNow(asked.current) !== before) show(null);
        return asked.current.activityId === null ? 'not-found' : 'no-match';
      }
      const home: MapPlace = { region: body.region?.code ?? null, area: body.area?.code ?? null };
      const href = hrefNow(home);
      if (placeNow.current === null || !samePlace(placeNow.current, home)) {
        window.history.pushState(null, '', href);
        setPlace(home);
      }
      const mark = `${Math.random().toString(36).slice(2)}-${marks.current.size}`;
      marks.current.set(mark, body.postcode);
      const entry = { [MARK]: mark };
      if (markOf(window.history.state) === null) window.history.pushState(entry, '', href);
      else window.history.replaceState(entry, '', href);
      show(body);
      return 'opened';
    },
    [read, hrefNow, show],
  );

  const closeOpened = useCallback(() => {
    openCall.current += 1;
    show(null);
    if (markOf(window.history.state) !== null) window.history.back();
  }, [show]);

  /** Another page of the opened postcode's sellers, or the same again. */
  const turnTo = useCallback(
    async (page: number): Promise<boolean> => {
      if (opened === null) return false;
      const result = await read({ postcode: opened.postcode }, page);
      if (result === null) return true;
      if (result.ok) show(result.body);
      return result.ok;
    },
    [opened, read, show],
  );

  const chooseActivity = useCallback((next: string | null) => {
    const href = mapHref(placeNow.current, next, asked.current.period);
    window.history.replaceState(window.history.state, '', href);
    setActivity(next);
  }, []);

  useEffect(() => {
    readAddress();
    const back = (event: PopStateEvent) => {
      readAddress();
      const mark = markOf(event.state);
      const postcode = mark === null ? undefined : marks.current.get(mark);
      openCall.current += 1;
      if (postcode === undefined) show(null);
      else {
        void read({ postcode }).then((result) => {
          if (result !== null) show(result.ok ? result.body : null);
        });
      }
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [readAddress, read, show]);

  // Another period or activity: the opened postcode is read again for it.
  const askedKey = `${periodKey}|${activityId}`;
  const readFor = useRef(askedKey);
  useEffect(() => {
    if (readFor.current === askedKey) return;
    readFor.current = askedKey;
    if (opened === null) return;
    setOpenedStale(true);
    if (reading.current === openCall.current) return;
    void turnTo(1).then((ok) => {
      // Never figures of other days under the new period.
      if (!ok) show(null);
    });
  }, [askedKey, opened, turnTo, show]);

  const failed = failure !== null && failure.key === key ? failure.reason : null;
  return {
    place,
    activityId,
    totals: loaded?.totals ?? null,
    /** What the shown figures were read for. */
    shown: loaded?.asked ?? { period, activityId },
    busy: enabled && failed === null && loaded?.key !== key,
    failure: failed,
    opened,
    openedActivity,
    openedStale,
    go,
    open,
    closeOpened,
    turnTo,
    chooseActivity,
    retry: () => setAttempt((count) => count + 1),
  };
}
