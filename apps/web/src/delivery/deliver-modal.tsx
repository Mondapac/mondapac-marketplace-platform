'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { Icon } from '../icons/icon.tsx';
import { isolate } from '../i18n/bidi.ts';
import { useStore } from '../shell/store-context.tsx';
import type { DeliveryLocatorSource, GeoPoint, Place, SavedAddress } from '../storefront/types.ts';
import { deliverToOf, deliverToValue, saveDeliverTo, type DeliverTo } from './deliver-to.ts';
import { addressLine, insideArea, locality } from './geo.ts';
import { deliveryAreaFor } from '../checkout/actions.ts';
import { Field } from '../checkout/field.tsx';
import { AREA_CHECK_MIN } from './area-check.ts';
import { liveLookup, sampleLookup, typedLookup } from './lookup.ts';
import { AddressSearchField, useAddressSearch } from './address-search.tsx';
import { DeliveryMap } from './delivery-map.tsx';
import { writeAddressPrefill } from './address-prefill.ts';
import { useAreaOutline } from './use-area-outline.ts';
import { useDeviceLocation } from './use-device-location.ts';

/** How the pin got where it is: an address picked, the pin moved, or the device location. */
type Origin = 'place' | 'pin' | 'device';

interface Pick {
  readonly point: GeoPoint;
  readonly origin: Origin;
  /** The address picked, or the suburb found at the pin or device location. */
  readonly place: Place | null;
  /** The saved address chosen, when the pick came from the address book. */
  readonly savedId?: string;
  /** The lookup has not yet answered for this point; `place` is still the one before. */
  readonly pending?: boolean;
}

const NOTHING_TYPED: DeliverTo = { suburb: '', postcode: '' };

const NARROW = '(max-width: 760px)';

/**
 * The Deliver to modal of the header button (approved design deliver-to-a-teal.html v3). From
 * 761px a centred dialog (controls left, map right); narrower, a full-screen sheet with the map on
 * top and a sticky footer. The buyer searches an address, uses the device location (asked for
 * only on tap), picks a saved address when signed in, or moves the pin. Confirm (only inside the
 * delivery area) sets the header's "<suburb> <postcode>" and refreshes the page. With the live
 * lookup (`source.live`) addresses and suburbs come from Mapbox through the buyer site's own
 * routes and "We deliver to this area" from the API's delivery area for the postcode. Without a map
 * token (`source.map`) the dialog is one column with no map. With the API but no address search the
 * buyer types suburb and postcode; without an API both are stubs on sample data.
 */
export function DeliverModal({ source }: { readonly source: DeliveryLocatorSource }) {
  const t = useTranslations('deliver');
  const locale = useLocale();
  const router = useRouter();
  const {
    deliverOpen: open,
    setDeliverOpen,
    deliverTo,
    setDeliverTo,
    deliverGuess,
    customer,
    setLoginOpen,
  } = useStore();
  /** The API is on but no address search is connected: the buyer types suburb and postcode. */
  const byHand = source.outlineFromApi === true && source.live !== true;
  /** The API answers whether we deliver to a postcode. */
  const asksArea = source.live === true || byHand;
  const lookup = useMemo(
    () =>
      source.live
        ? liveLookup({ area: deliveryAreaFor })
        : byHand
          ? typedLookup({ area: deliveryAreaFor })
          : sampleLookup(source),
    [source, byHand],
  );
  const { map } = source;
  const [mapFailed, setMapFailed] = useState(false);
  const mapShown = map !== undefined && !mapFailed;
  // The real outline of the areas open for delivery (API on), read when the modal first opens.
  const { outline, boundary, areaName } = useAreaOutline(source, open, locale);
  /** The API's answer for the last postcode asked. */
  const [areaAnswer, setAreaAnswer] = useState<{
    readonly postcode: string;
    readonly delivers: boolean | null;
  } | null>(null);
  /** Goes up to ask about the same postcode again, after the API did not answer. */
  const [asks, setAsks] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [pick, setPick] = useState<Pick>({
    point: source.start.point,
    origin: 'place',
    place: byHand ? null : source.start,
  });
  const [typed, setTyped] = useState<DeliverTo>(NOTHING_TYPED);
  /** Confirm was pressed with a field still empty: each one says so. */
  const [tried, setTried] = useState(false);
  const finder = useAddressSearch({
    lookup,
    live: source.live === true,
    // Rank towards the pin only once the buyer set it: the start point is the sample area's.
    near: pick.point === source.start.point ? undefined : pick.point,
    onPick: (place) => {
      // A device location still on its way does not replace the newer pick.
      device.reset();
      choose(place);
    },
  });
  const device = useDeviceLocation(open, (point) => {
    finder.setQuery('');
    pinAt(point, 'device');
  });
  const { locating } = device;
  /** A saved address could not be looked up; shown under the saved addresses. */
  const [savedFailed, setSavedFailed] = useState(false);
  /** "Save to my addresses": asking for the storable answer, or it failed. */
  const [keeping, setKeeping] = useState<'idle' | 'busy' | 'failed'>('idle');
  const confirmed = useRef<Pick | null>(null);
  /** The pick made from the guessed area on opening; the guess note shows while it stands. */
  const guessPick = useRef<Pick | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const openNow = useRef(open);
  const placeTicket = useRef(0);
  const ids = useId();
  const titleId = `${ids}-title`;

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    openNow.current = open;
    if (!open) return;
    // A click does not focus the button in every browser (Safari): fall back to the header's.
    opener.current =
      document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : document.querySelector('.top .deliver');
    finder.close();
    finder.setQuery('');
    device.reset();
    setSavedFailed(false);
    setKeeping('idle');
    setTried(false);
    if (byHand) typePlace(deliverTo ?? deliverGuess ?? NOTHING_TYPED);
    else if (confirmed.current) setPick(confirmed.current);
    else if (deliverTo ?? deliverGuess) {
      const ticket = ++placeTicket.current;
      // A confirmed location, or else the area guessed from the connection: the buyer confirms it.
      void lookup.locate((deliverTo ?? deliverGuess)!).then((place) => {
        if (!place || ticket !== placeTicket.current) return;
        const next: Pick = { point: place.point, origin: 'place', place };
        guessPick.current = deliverTo ? null : next;
        setPick(next);
      });
    }
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
    dialog.current
      ?.querySelector<HTMLElement>(narrow ? (map ? '.lmx' : '.lmh .iconbtn') : 'input')
      ?.focus({ preventScroll: true });
    return () => {
      // The next opening tries the map again.
      setMapFailed(false);
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
    // Only opening resets the modal; the stored location is read at that moment.
  }, [open]);

  const postcode = pick.place?.postcode;
  useEffect(() => {
    if (!asksArea || !open || postcode === undefined) return;
    let current = true;
    void lookup.delivers(postcode).then((delivers) => {
      if (current) setAreaAnswer({ postcode, delivers });
    });
    return () => {
      current = false;
    };
  }, [asksArea, open, postcode, lookup, asks]);
  const answered = areaAnswer?.postcode === postcode ? areaAnswer?.delivers : undefined;
  // The API's yes or no wins; with no answer the area's boundary is the preview. A typed suburb has
  // no point to compare with it.
  const inside =
    typeof answered === 'boolean' ? answered : !byHand && insideArea(pick.point, boundary);
  const checking = asksArea && postcode !== undefined && answered === undefined;
  /** The API did not answer for this postcode: the boundary preview stands, unconfirmed. */
  const unconfirmed = asksArea && answered === null;
  /** Not a "no": the check did not answer and nothing says the place is inside. */
  const unchecked = !inside && unconfirmed;
  /** Confirm asks the API once more instead of confirming. */
  const askAgain = unchecked && !pick.pending;
  const ready = inside && pick.place !== null && !pick.pending && !checking;
  const area = areaName ?? t('our-area');
  const outside = unchecked
    ? t('area-check-failed')
    : areaName === null
      ? t('out-of-area-unnamed')
      : t('out-of-area', { area });

  const close = () => setDeliverOpen(false);
  const choose = (place: Place, savedId?: string) => {
    placeTicket.current++;
    setKeeping('idle');
    setPick({ point: place.point, origin: 'place', place, ...(savedId ? { savedId } : {}) });
    finder.close();
  };
  const pinAt = (point: GeoPoint, origin: Origin) => {
    const ticket = ++placeTicket.current;
    setKeeping('idle');
    // The place found before stays until the lookup answers, so the summary does not flicker.
    setPick((before) => ({ point, origin, place: before.place, pending: true }));
    void lookup.suburbAt(point).then((place) => {
      if (ticket === placeTicket.current) setPick({ point, origin, place });
    });
  };
  /** Suburb and postcode typed by hand: a place once both are there. */
  const typePlace = (to: DeliverTo) => {
    setTyped(to);
    const suburb = to.suburb.trim();
    const postcode = to.postcode.trim();
    // Only what the header's cookie can hold.
    const whole =
      postcode.length >= AREA_CHECK_MIN && deliverToOf(deliverToValue({ suburb, postcode }));
    setPick({
      point: source.start.point,
      origin: 'place',
      place: whole
        ? {
            ...whole,
            id: `${postcode}:${suburb}`,
            street: '',
            region: '',
            point: source.start.point,
          }
        : null,
    });
  };
  const chooseSaved = (address: SavedAddress, line: string) => {
    const { id } = address;
    setSavedFailed(false);
    if (byHand) {
      // The address book has the suburb and postcode; nothing needs to be looked up.
      setTyped(NOTHING_TYPED);
      const { street, suburb, region, postcode } = address;
      const { point } = source.start;
      choose({ id, street, suburb, region: region ?? '', postcode, point }, id);
      return;
    }
    lookup.search(line).then(
      (found) => {
        const place = found.find((p) => addressLine(p) === line) ?? found[0];
        if (place) {
          finder.setQuery('');
          choose(place, id);
        } else setSavedFailed(true);
      },
      () => setSavedFailed(true),
    );
  };
  /** A street address picked from the search, not yet in the signed-in buyer's address book. */
  const keepable =
    customer !== null && pick.origin === 'place' && !pick.savedId && !!pick.place?.street;
  const keep = () => {
    if (!pick.place || keeping === 'busy') return;
    const ticket = placeTicket.current;
    setKeeping('busy');
    void lookup.keep(pick.place).then((place) => {
      if (!openNow.current || ticket !== placeTicket.current) return;
      if (
        !place ||
        !writeAddressPrefill({
          street: place.street,
          suburb: place.suburb,
          postcode: place.postcode,
        })
      ) {
        setKeeping('failed');
        return;
      }
      setKeeping('idle');
      close();
      router.push('/account/addresses');
    });
  };
  const postcodeMissing = typed.postcode.trim().length < AREA_CHECK_MIN;
  // Whole, but not something the header's cookie can hold (checked beside a name that is right).
  const postcodeWrong =
    !postcodeMissing &&
    !deliverToOf(deliverToValue({ suburb: 'A', postcode: typed.postcode.trim() }));
  // With a right postcode it is the suburb that is empty, or not a name.
  const suburbMissing = !typed.suburb.trim() || !(postcodeMissing || postcodeWrong);
  const confirm = () => {
    if (byHand && !pick.place) {
      setTried(true);
      dialog.current?.querySelectorAll<HTMLElement>('.lmb input')[suburbMissing ? 0 : 1]?.focus();
      return;
    }
    if (askAgain) {
      setAreaAnswer(null);
      setAsks((n) => n + 1);
      return;
    }
    if (!ready || !pick.place) return;
    const to = { suburb: pick.place.suburb, postcode: pick.place.postcode };
    saveDeliverTo(to);
    setDeliverTo(to);
    confirmed.current = pick;
    guessPick.current = null;
    close();
    router.refresh();
  };

  // Esc closes; Tab stays inside the dialog.
  const onDialogKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab' || !dialog.current) return;
    const focusable = [
      ...dialog.current.querySelectorAll<HTMLElement>('button, input, a[href]'),
    ].filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!mounted || !open) return null;

  let summary: string;
  if (pick.origin === 'place')
    summary = pick.place ? isolate(addressLine(pick.place), locale) : area;
  else if (!inside && !unchecked)
    summary = t(pick.origin === 'device' ? 'device-outside' : 'dropped-outside', { area });
  else
    summary = t(pick.origin === 'device' ? 'device-near' : 'dropped-near', {
      place: pick.place ? isolate(locality(pick.place), locale) : area,
    });
  let status: string;
  if (checking) status = t('checking');
  else if (inside) status = t('in-area');
  else status = outside;
  // One short announcement per settled pick, not the whole summary box on every change.
  const announced =
    pick.pending || checking || (byHand && !pick.place) ? '' : `${summary}. ${status}`;

  return createPortal(
    <div className="lmw">
      <div className="lmscrim" onClick={close} />
      <div className="lmbox">
        <div
          className={map ? 'lmdlg' : 'lmdlg nomap'}
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={onDialogKey}
        >
          <div className="lmside">
            <div className="lmh">
              <h2 id={titleId}>{t('title')}</h2>
              <button className="iconbtn" type="button" aria-label={t('close')} onClick={close}>
                <Icon name="close" />
              </button>
            </div>
            <div className="lmb">
              {byHand ? (
                <form
                  className="frow two"
                  id={`${ids}-typed`}
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    confirm();
                  }}
                >
                  <Field
                    label={t('suburb')}
                    autoComplete="address-level2"
                    value={typed.suburb}
                    onText={(suburb) => typePlace({ ...typed, suburb })}
                    error={
                      tried && !pick.place && suburbMissing
                        ? t(typed.suburb.trim() ? 'suburb-wrong' : 'missing-suburb')
                        : undefined
                    }
                    required
                  />
                  <Field
                    label={t('postcode')}
                    autoComplete="postal-code"
                    value={typed.postcode}
                    onText={(postcode) => typePlace({ ...typed, postcode })}
                    error={
                      tried && !pick.place && (postcodeMissing || postcodeWrong)
                        ? t(postcodeWrong ? 'postcode-wrong' : 'missing-postcode')
                        : undefined
                    }
                    required
                  />
                </form>
              ) : (
                <>
                  <AddressSearchField search={finder} label={t('search-label')} />
                  <button
                    className="lmgps"
                    type="button"
                    aria-busy={locating === 'busy' || undefined}
                    onClick={() => {
                      finder.close();
                      device.locate();
                    }}
                  >
                    {locating === 'busy' ? (
                      <>
                        <span className="spin" aria-hidden="true" />
                        {t('finding')}
                      </>
                    ) : (
                      <>
                        <Icon name="gps" />
                        {t('use-location')}
                      </>
                    )}
                  </button>
                  {locating === 'blocked' || locating === 'failed' ? (
                    <Problem>{t(locating)}</Problem>
                  ) : null}
                </>
              )}
              <p className="sr-only" role="status">
                {announced}
              </p>
              {byHand && !pick.place ? null : (
                <div className="lmsel">
                  <small>{t('delivering-to')}</small>
                  <b>{summary}</b>
                  {checking ? (
                    <span className="lmst" id={`${ids}-checking`}>
                      <span className="spin" aria-hidden="true" />
                      {t('checking')}
                    </span>
                  ) : inside ? (
                    <span className="lmst ok">
                      <Icon name="check" />
                      {t('in-area')}
                    </span>
                  ) : (
                    <span className="lmst no">
                      <Icon name="info" />
                      <span>{outside}</span>
                    </span>
                  )}
                  {unconfirmed && inside ? <small>{t('area-unconfirmed')}</small> : null}
                  {pick.origin === 'device' && inside ? (
                    <small>{t(mapShown ? 'device-note' : 'device-note-no-map')}</small>
                  ) : null}
                  {pick === guessPick.current ? (
                    <small>{t('guess-note')}</small>
                  ) : source.live && pick.origin === 'place' && pick.place?.street === '' ? (
                    <small>{t(mapShown ? 'suburb-hint' : 'suburb-hint-no-map')}</small>
                  ) : null}
                  {keepable ? (
                    <button
                      className="lnk lmkeep"
                      type="button"
                      aria-busy={keeping === 'busy' || undefined}
                      onClick={keep}
                    >
                      {keeping === 'busy' ? t('keeping') : t('keep')}
                    </button>
                  ) : null}
                </div>
              )}
              {keepable && keeping === 'failed' ? <Problem>{t('keep-failed')}</Problem> : null}
              {customer ? (
                <fieldset className="lmsv">
                  <legend>{t('saved')}</legend>
                  <div className="aopts">
                    {customer.addresses.map((address) => {
                      const line = savedLine(address);
                      return (
                        <label className="aopt" key={address.id}>
                          <input
                            type="radio"
                            name={`${ids}-saved`}
                            value={address.id}
                            checked={pick.savedId === address.id}
                            onChange={() => chooseSaved(address, line)}
                          />
                          <b>{isolate(recipientName(address), locale)}</b>
                          <span>{isolate(line, locale)}</span>
                        </label>
                      );
                    })}
                  </div>
                  {savedFailed ? <Problem>{t('saved-failed')}</Problem> : null}
                </fieldset>
              ) : (
                <p className="lmpriv">
                  {t.rich('log-in', {
                    login: (chunks) => (
                      <button
                        className="lnk"
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => {
                          close();
                          setLoginOpen(true, { for: 'deliver' });
                        }}
                      >
                        {chunks}
                      </button>
                    ),
                  })}
                </p>
              )}
              <p className="lmpriv">
                {t(byHand ? 'privacy-typed' : customer ? 'privacy-account' : 'privacy-guest')}
              </p>
              {source.live ? (
                <p className="lmpriv">{t(map ? 'privacy-provider' : 'privacy-provider-no-map')}</p>
              ) : null}
              {!deliverTo && deliverGuess ? (
                <p className="lmpriv">{t('privacy-estimate')}</p>
              ) : null}
            </div>
            <div className="lmf">
              <button className="btn ghost" type="button" onClick={close}>
                {t('cancel')}
              </button>
              <button
                className="btn"
                aria-disabled={!ready && !askAgain && !(byHand && !pick.place)}
                aria-describedby={checking ? `${ids}-checking` : undefined}
                {...(byHand
                  ? { type: 'submit', form: `${ids}-typed` }
                  : { type: 'button', onClick: confirm })}
              >
                {t('confirm')}
              </button>
            </div>
          </div>
          {map ? (
            <DeliveryMap
              map={map}
              onFailed={() => setMapFailed(true)}
              areaName={area}
              boundary={boundary}
              credit={outline?.credit}
              point={pick.point}
              outside={!inside && !unchecked}
              accuracy={pick.origin === 'device' && inside}
              onMove={(point) => {
                finder.setQuery('');
                finder.close();
                pinAt(point, 'pin');
              }}
            >
              <button className="iconbtn lmx" type="button" aria-label={t('close')} onClick={close}>
                <Icon name="close" />
              </button>
            </DeliveryMap>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <div className="lmerr" role="alert">
      <Icon name="info" />
      <span>{children}</span>
    </div>
  );
}
