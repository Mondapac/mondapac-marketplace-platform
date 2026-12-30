'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { AddressSearchField, useAddressSearch } from '../delivery/address-search.tsx';
import { AREA_CHECK_MIN, askArea, useAreaCheck } from '../delivery/area-check.ts';
import { DeliveryMap } from '../delivery/delivery-map.tsx';
import { addressLine, locality } from '../delivery/geo.ts';
import { liveLookup, sampleLookup } from '../delivery/lookup.ts';
import { useAreaOutline } from '../delivery/use-area-outline.ts';
import { useDeviceLocation } from '../delivery/use-device-location.ts';
import { isolate, ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { CheckoutSource, GeoPoint, SavedAddress, ServiceArea } from '../storefront/types.ts';
import { deliveryAreaFor } from './actions.ts';
import { matchAddresses, orderAddresses, SEARCH_FROM } from './address-picker.tsx';
import { Field, postcodeKeyboard } from './field.tsx';
import {
  missingFields,
  placeOf,
  splitName,
  storable,
  streetToCheck,
  withUnit,
  type AddressField,
  type AddressToSave,
  type NewAddress,
  type SaveAnswer,
} from './new-address.ts';

// The checkout's one address modal (approved design checkout-add-address v2): choose a saved
// address, or add one by search, on the map, with the device location or by hand. A centred
// dialog (controls beside the map), a full screen on a phone with the map on top. The search and
// the map are the Deliver to modal's; without a live lookup (API on, Mapbox off) there is neither
// and the address is typed. Without a map token there is only the search.

const NARROW = '(max-width: 760px)';
/** How long the pin rests before its address is asked: a drag is many moves, one question. */
const PIN_PAUSE_MS = 400;

/** "We do not deliver to 4870 yet", with where the Market delivers when the names are known. */
function outsideArea(
  t: ReturnType<typeof useTranslations<'checkout'>>,
  postcode: string,
  area: ServiceArea,
): string {
  return area.name === null
    ? t('outside-area-unnamed', { postcode })
    : t('outside-area', { postcode, area: area.name });
}

export function AddressModal({
  source,
  addresses,
  choice,
  draft,
  onDraft,
  saving,
  onSaving,
  onSave,
  onUse,
  onClose,
}: {
  readonly source: CheckoutSource;
  readonly addresses: readonly SavedAddress[];
  /** The address the order goes to now; null when none is saved. */
  readonly choice: string | null;
  /** The new address so far; the page keeps it while the modal is closed. */
  readonly draft: NewAddress;
  readonly onDraft: Dispatch<SetStateAction<NewAddress>>;
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
  /** Saves the address and makes it the chosen one; the page then closes the modal. */
  readonly onSave: (address: AddressToSave) => Promise<SaveAnswer>;
  readonly onUse: (id: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('checkout');
  const td = useTranslations('deliver');
  const locale = useLocale();
  const ids = useId();
  const { deliverTo, deliverGuess } = useStore();
  const { locator } = source;
  const canSearch = locator.live === true || locator.addresses.length > 0;
  const map = canSearch ? locator.map : undefined;
  const [mapFailed, setMapFailed] = useState(false);
  const mapShown = map !== undefined && !mapFailed;
  const lookup = useMemo(
    () => (locator.live ? liveLookup({ area: deliveryAreaFor }) : sampleLookup(locator)),
    [locator],
  );
  const hasBook = addresses.length > 0;
  const [adding, setAdding] = useState(!hasBook);
  const step = canSearch ? draft.step : 'manual';
  const view = adding ? step : 'list';

  const dialog = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const another = useRef<HTMLButtonElement>(null);

  // --- The saved addresses ---
  const [pending, setPending] = useState(choice);
  const [filter, setFilter] = useState('');
  const ordered = useMemo(() => orderAddresses(addresses), [addresses]);
  const shown = matchAddresses(ordered, filter);
  const chosen = addresses.find((a) => a.id === pending);
  /** Where each address looked at stands on the map; null when it was not found. */
  const [spots, setSpots] = useState<Readonly<Record<string, GeoPoint | null>>>({});
  const lookFor = view === 'list' && mapShown && chosen && !(chosen.id in spots) ? chosen : null;
  useEffect(() => {
    if (lookFor === null) return;
    let current = true;
    const place = (point: GeoPoint | null) => {
      if (current) setSpots((before) => ({ ...before, [lookFor.id]: point }));
    };
    lookup.search(savedLine({ ...lookFor, line2: null })).then(
      (found) =>
        place(found.find((p) => p.street !== '' && p.postcode === lookFor.postcode)?.point ?? null),
      () => place(null),
    );
    return () => {
      current = false;
    };
  }, [lookFor, lookup]);

  // --- Finding a new address ---
  const update = (next: Partial<NewAddress>) => onDraft((before) => ({ ...before, ...next }));
  const area = useAreaOutline(locator, canSearch, locale);
  /** The buyer's delivery location (its suburb): where the map opens and what ranks first. */
  const [near, setNear] = useState<GeoPoint | null>(null);
  const located = deliverTo ?? deliverGuess;
  useEffect(() => {
    if (!canSearch || located === null) return;
    let current = true;
    void lookup.locate(located).then((place) => {
      if (current && place) setNear(place.point);
    });
    return () => {
      current = false;
    };
    // Read once, as the modal opens.
  }, []);
  const pinTicket = useRef(0);
  const pinTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const finder = useAddressSearch({
    lookup,
    live: locator.live === true,
    // Without a delivery location, places near the delivery area rank first.
    near: draft.found?.point ?? near ?? centreOf(area.outline?.bounds) ?? undefined,
    initial: draft.query,
    onPick: (place) => {
      pinTicket.current++;
      startAgain();
      update({
        step: 'details',
        query: addressLine(place),
        found: { point: place.point, origin: 'search', place, state: 'ready' },
        foundStreet: place.street,
      });
    },
  });
  const search = {
    ...finder,
    type: (query: string) => {
      // Typing is a newer choice than a device location still on its way.
      device.reset();
      update({ query });
      finder.type(query);
    },
    clear: () => {
      update({ query: '' });
      finder.clear();
    },
  };
  const pinAt = (point: GeoPoint, origin: 'pin' | 'device') => {
    if (saving) return;
    startAgain();
    const ticket = ++pinTicket.current;
    finder.close();
    finder.setQuery('');
    update({
      step: 'details',
      query: '',
      found: { point, origin, place: null, state: 'busy' },
      foundStreet: '',
    });
    clearTimeout(pinTimer.current);
    pinTimer.current = setTimeout(
      () => {
        void lookup.addressAt(point).then((place) => {
          if (ticket !== pinTicket.current) return;
          update({
            found: { point, origin, place, state: place ? 'ready' : 'none' },
            foundStreet: place?.street ?? '',
          });
        });
      },
      origin === 'pin' ? PIN_PAUSE_MS : 0,
    );
  };
  useEffect(() => {
    // Closed while the pin's address was asked: ask again.
    if (draft.found?.state === 'busy')
      pinAt(draft.found.point, draft.found.origin === 'device' ? 'device' : 'pin');
    return () => {
      pinTicket.current++;
      clearTimeout(pinTimer.current);
    };
    // Only as the modal opens and closes.
  }, []);
  const device = useDeviceLocation(true, (point) => pinAt(point, 'device'));

  // --- The recipient, and saving ---
  const at = placeOf({ ...draft, step });
  const check = useAreaCheck(source, at.postcode);
  const [tries, setTries] = useState(0);
  const [problem, setProblem] = useState<'failed' | 'limit' | 'area' | null>(null);
  const [refused, setRefused] = useState<readonly AddressField[]>([]);
  /** Fields the API refused for this address: they stay, and win, until another address is chosen. */
  const [toFix, setToFix] = useState<readonly AddressField[]>([]);
  const missing = tries > 0 ? missingFields({ ...draft, step }) : [];
  // A refused save takes the keyboard to the first field to fix.
  useLayoutEffect(() => {
    if (tries > 0) dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  const setField = (field: AddressField | 'unit', next: Partial<NewAddress>) => {
    update(next);
    setProblem(null);
    setRefused((before) => before.filter((f) => f !== field));
  };
  /** Another address: what was said of the last one is gone, and a location on its way is dropped. */
  const startAgain = () => {
    setTries(0);
    setProblem(null);
    setRefused([]);
    setToFix([]);
    device.reset();
  };
  const goTo = (next: NewAddress['step']) => {
    if (saving) return;
    startAgain();
    finder.close();
    update({ step: next, notKept: false });
  };
  const save = async () => {
    if (saving) return;
    setProblem(null);
    setRefused([]);
    const { found } = draft;
    if (step === 'details' && found?.place == null) return;
    if (missingFields({ ...draft, step }).length > 0) {
      setTries((n) => n + 1);
      return;
    }
    const name = splitName(draft.name)!;
    onSaving(true);
    try {
      // Sent before the postcode was answered, or after a check that failed: asked once more.
      const answer =
        check.state === 'in' || check.state === 'out' ? check : await askArea(source, at.postcode);
      if (answer.state !== 'in') {
        if (answer.state === 'failed') setProblem('area');
        setTries((n) => n + 1);
        return;
      }
      let place = { street: at.street, suburb: at.suburb };
      let mapRegion: string | null = null;
      if (step === 'details') {
        const seen = found!.place!;
        // Only Mapbox's permanent answer may be stored (`keepUrl`): asked now, for this address.
        const kept = storable(seen, at.street, await lookup.keep({ ...seen, street: at.street }));
        if (kept === null) {
          // The buyer's own correction is theirs to keep; the map's text is not.
          const own = at.street === seen.street.trim() ? '' : at.street;
          update({ step: 'manual', notKept: true, street: own, suburb: '', postcode: '' });
          return;
        }
        place = kept;
        mapRegion = kept.region || null;
      }
      const result = await onSave({
        ...name,
        phone: draft.phone.trim(),
        street: withUnit(draft.unit, place.street),
        line2: null,
        suburb: place.suburb,
        region:
          (toFix.includes('region') && draft.region.trim()) ||
          (answer.region ?? (draft.region.trim() || mapRegion)),
        postcode: at.postcode,
        deliveryNotes: draft.note.trim() || null,
      });
      if (result.ok) return;
      setProblem(result.reason);
      setRefused(result.fields);
      setToFix(result.fields);
      // A found address shows no suburb or postcode field: the buyer corrects them by hand.
      if (step === 'details' && result.fields.some((f) => f === 'suburb' || f === 'postcode'))
        update({ step: 'manual', ...place, postcode: at.postcode });
      setTries((n) => n + 1);
    } finally {
      onSaving(false);
    }
  };

  // --- The dialog ---
  // A layout effect: the page is usable again in the same step as the dialog leaves it.
  useLayoutEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // The rest of the page is inert, so focus and screen readers stay in the dialog.
    const others = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== root.current && !el.hasAttribute('inert'),
    );
    for (const el of others) el.setAttribute('inert', '');
    return () => {
      document.body.style.overflow = overflow;
      for (const el of others) el.removeAttribute('inert');
    };
  }, []);
  // Each view starts at its first thing to do. On a phone that would open the keyboard over the
  // map, so the title takes the focus there; a pin being moved keeps it.
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.lmpin'))
      return;
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
    const fields = [...el.querySelectorAll<HTMLInputElement>('.lmb input')];
    const first =
      view === 'list'
        ? (fields.find((f) => f.type === 'search') ?? fields.find((f) => f.checked) ?? fields[0])
        : view === 'find'
          ? fields[0]
          : fields.find((f) => !f.readOnly && f.required && f.value === '');
    const wrong = el.querySelector<HTMLElement>('.lmb [aria-invalid="true"]');
    const target = wrong ?? (narrow || !first ? heading.current : first);
    target?.focus({ preventScroll: true });
    el.querySelector('.lmb')?.scrollTo?.(0, 0);
  }, [view]);

  // Escape and the scrim go back to the saved addresses first; what was typed stays either way.
  // An address on its way to the address book is not called back, so nothing closes until it is there.
  const close = () => {
    if (!saving) onClose();
  };
  const back = () => {
    if (saving) return;
    device.reset();
    if (view !== 'list' && hasBook) setAdding(false);
    else onClose();
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      back();
      return;
    }
    if (event.key !== 'Tab' || !dialog.current) return;
    const focusable = [
      ...dialog.current.querySelectorAll<HTMLElement>('button, input, textarea, a[href]'),
    ].filter(
      (el) =>
        !el.hasAttribute('disabled') &&
        !el.hasAttribute('readonly') &&
        el.getClientRects().length > 0,
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const from = document.activeElement;
    if (event.shiftKey && (from === first || from === heading.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && from === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (view === 'list') {
      if (!chosen) return;
      onUse(chosen.id);
      onClose();
    } else if (view !== 'find') void save();
  };

  // --- What each view shows ---
  const error = (field: AddressField): string | undefined =>
    refused.includes(field)
      ? t(field === 'region' ? 'region-missing' : 'field-refused')
      : missing.includes(field)
        ? t(field === 'name' ? 'use-address-full-name' : `missing-${field}`)
        : undefined;
  const areaError =
    check.state === 'out'
      ? outsideArea(t, ltr(at.postcode, locale), source.serviceArea)
      : check.state === 'failed'
        ? t('area-check-failed')
        : null;
  const areaLine =
    check.state === 'in' ? (
      <span className="lmst ok">
        <Icon name="check" />
        {t('we-deliver-here')}
      </span>
    ) : check.state === 'checking' ? (
      <span className="lmst">
        <span className="spin" aria-hidden="true" />
        {td('checking')}
      </span>
    ) : null;
  const { found } = draft;
  const place = found?.place ?? null;
  /** A found address that cannot be delivered to, or no address at the pin: choose another. */
  const deadEnd =
    view === 'details' && (found?.state === 'none' || (place !== null && check.state === 'out'));
  // The answer about the postcode takes the recipient's fields away; the focus must not go with them.
  useEffect(() => {
    if (deadEnd && !dialog.current?.contains(document.activeElement)) another.current?.focus();
  }, [deadEnd]);
  const regionField =
    toFix.includes('region') || (check.region === null && check.state === 'in') ? (
      <Field
        label={t('region')}
        autoComplete="address-level1"
        value={draft.region}
        onText={(region) => setField('region', { region })}
        error={error('region')}
      />
    ) : null;
  const streetField = (value: string, key: 'street' | 'foundStreet', hint?: string) => (
    <Field
      label={t('street-address')}
      autoComplete="address-line1"
      value={value}
      onText={(text) => setField('street', { [key]: text })}
      error={error('street')}
      required
      {...(hint ? { hint } : {})}
    />
  );
  const recipient = (
    <>
      <div className="frow two">
        <Field
          label={t('full-name')}
          autoComplete="name"
          value={draft.name}
          onText={(name) => setField('name', { name })}
          error={error('name')}
          required
        />
        <Field
          label={t('unit-optional')}
          autoComplete="address-line2"
          value={draft.unit}
          onText={(unit) => setField('unit', { unit })}
        />
      </div>
      <Field
        label={t('mobile')}
        type="tel"
        autoComplete="tel"
        inputMode="tel"
        hint={t('mobile-hint')}
        value={draft.phone}
        onText={(phone) => setField('phone', { phone })}
        error={error('phone')}
        required
      />
      <div className={error('note') ? 'fld bad' : 'fld'}>
        <label htmlFor={`${ids}-note`}>{t('instructions')}</label>
        <textarea
          id={`${ids}-note`}
          rows={2}
          dir={draft.note ? 'auto' : undefined}
          placeholder={t('instructions-placeholder')}
          aria-invalid={error('note') ? true : undefined}
          aria-describedby={error('note') ? `${ids}-note-error` : undefined}
          value={draft.note}
          onChange={(event) => setField('note', { note: event.target.value })}
        />
        {error('note') ? (
          <span className="err" id={`${ids}-note-error`} role="alert">
            {error('note')}
          </span>
        ) : null}
      </div>
    </>
  );
  const privacy = canSearch ? (
    <p className="lmpriv">{t(map ? 'address-privacy' : 'address-privacy-no-map')}</p>
  ) : null;
  const spot = chosen ? spots[chosen.id] : undefined;

  let body: ReactNode;
  if (view === 'list')
    body = (
      <>
        {addresses.length >= SEARCH_FROM ? (
          <div className="fld">
            <label htmlFor={`${ids}-q`}>{t('dialog-search')}</label>
            <input
              id={`${ids}-q`}
              type="search"
              autoComplete="off"
              dir={filter ? 'auto' : undefined}
              placeholder={t('dialog-search-placeholder')}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              // Enter filters; it never sends the address that was chosen before.
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault();
              }}
            />
          </div>
        ) : null}
        <button className="pkadd" type="button" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          {t('new-address')}
        </button>
        <div className="pklist" role="radiogroup" aria-label={t('dialog-title')}>
          {shown.map((a) => (
            <label className="aopt" key={a.id}>
              <input
                type="radio"
                name={`${ids}-address`}
                value={a.id}
                checked={pending === a.id}
                onChange={() => setPending(a.id)}
              />
              <b>
                {isolate(recipientName(a), locale)}
                {a.isDefault ? <span className="badge">{t('default')}</span> : null}
              </b>
              <span>{isolate(savedLine(a), locale)}</span>
              <span>{ltr(a.phone, locale)}</span>
            </label>
          ))}
        </div>
        <p className="acst" role="status">
          {shown.length === 0
            ? t('dialog-no-match')
            : mapShown && spot === null
              ? t('address-not-on-map')
              : null}
        </p>
        {privacy}
      </>
    );
  else if (view === 'find')
    body = (
      <>
        <AddressSearchField search={search} label={td('search-label')} />
        <button
          className="lmgps"
          type="button"
          aria-busy={device.locating === 'busy' || undefined}
          onClick={() => {
            finder.close();
            device.locate();
          }}
        >
          {device.locating === 'busy' ? (
            <>
              <span className="spin" aria-hidden="true" />
              {td('finding')}
            </>
          ) : (
            <>
              <Icon name="gps" />
              {td('use-location')}
            </>
          )}
        </button>
        {device.locating === 'blocked' || device.locating === 'failed' ? (
          <Problem>{td(device.locating)}</Problem>
        ) : null}
        <button className="lnk acm" type="button" onClick={() => goTo('manual')}>
          {t('enter-address-manually')}
        </button>
        {privacy}
      </>
    );
  else if (view === 'details')
    body = (
      <>
        <p className="sr-only" role="status">
          {place === null
            ? found?.state === 'none'
              ? t('no-address-at-pin')
              : ''
            : check.state === 'checking'
              ? ''
              : `${isolate(addressLine(place), locale)}. ${areaError ?? t('we-deliver-here')}`}
        </p>
        <div className={deadEnd ? 'adpick bad' : 'adpick'}>
          <Icon name="pin" />
          <div>
            {place ? (
              <>
                <b>{isolate(draft.foundStreet.trim() || place.street || place.suburb, locale)}</b>
                <small>{isolate(locality(place), locale)}</small>
                {areaError ? (
                  <span className="lmst no">
                    <Icon name="info" />
                    <span>{areaError}</span>
                  </span>
                ) : (
                  areaLine
                )}
              </>
            ) : found?.state === 'none' ? (
              <b>{t('no-address-at-pin')}</b>
            ) : (
              <span className="lmst">
                <span className="spin" aria-hidden="true" />
                {t('finding-address')}
              </span>
            )}
          </div>
          {deadEnd ? null : (
            <button
              className="lnk"
              type="button"
              aria-label={t('change-address-search')}
              onClick={() => goTo('find')}
            >
              {t('change')}
            </button>
          )}
        </div>
        {deadEnd ? (
          <>
            <button className="lmgps" type="button" ref={another} onClick={() => goTo('find')}>
              <Icon name="search" />
              {t('choose-another-address')}
            </button>
            {found?.state === 'none' ? (
              <button className="lnk acm" type="button" onClick={() => goTo('manual')}>
                {t('enter-address-manually')}
              </button>
            ) : null}
          </>
        ) : (
          <>
            {place && found && (streetToCheck(found) || toFix.includes('street'))
              ? streetField(
                  draft.foundStreet,
                  'foundStreet',
                  t(place.street ? 'street-check-hint' : 'street-add-hint'),
                )
              : null}
            {regionField}
            {recipient}
          </>
        )}
        {privacy}
      </>
    );
  else {
    const postcodeError =
      error('postcode') ??
      (at.postcode.length >= AREA_CHECK_MIN || tries > 0 ? (areaError ?? undefined) : undefined);
    body = (
      <>
        {draft.notKept ? <Problem>{t('address-not-kept')}</Problem> : null}
        {canSearch ? (
          <button className="lnk acm" type="button" onClick={() => goTo('find')}>
            {t('search-instead')}
          </button>
        ) : null}
        {streetField(draft.street, 'street')}
        <Field
          label={t('suburb')}
          autoComplete="address-level2"
          value={draft.suburb}
          onText={(suburb) => setField('suburb', { suburb })}
          error={error('suburb')}
          required
        />
        <div className="frow two">
          {regionField ?? (
            <Field
              label={t('region')}
              value={check.region ?? ''}
              hint={t('region-hint')}
              readOnly
            />
          )}
          <Field
            label={t('postcode')}
            autoComplete="postal-code"
            inputMode={postcodeKeyboard(source.serviceArea)}
            value={draft.postcode}
            onText={(postcode) => {
              setField('postcode', { postcode });
              // Another postcode, another state: the check says it again.
              setToFix((before) => before.filter((f) => f !== 'region'));
            }}
            error={postcodeError}
            required
          />
        </div>
        <p className="sr-only" role="status">
          {at.postcode.length >= AREA_CHECK_MIN && check.state === 'in'
            ? `${ltr(at.postcode, locale)}. ${t('we-deliver-here')}`
            : ''}
        </p>
        {at.postcode.length >= AREA_CHECK_MIN ? areaLine : null}
        {recipient}
      </>
    );
  }

  const canSave = (view === 'details' && !deadEnd) || view === 'manual';
  const mapPoint =
    (view === 'list' ? spot : draft.found?.point) ??
    near ??
    centreOf(area.outline?.bounds) ??
    locator.start.point;
  return createPortal(
    <div className="lmw adm" ref={root}>
      <div className="lmscrim" onClick={back} />
      <div className="lmbox">
        <div
          className={`lmdlg${map ? '' : ' nomap'}${view === 'find' ? ' find' : ''}`}
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${ids}-title`}
          onKeyDown={onKey}
        >
          <form className="lmside" noValidate onSubmit={submit}>
            <div className="lmh">
              <h2 id={`${ids}-title`} ref={heading} tabIndex={-1}>
                {view === 'list' ? t('dialog-title') : t('dialog-add-title')}
              </h2>
              <button
                className="iconbtn"
                type="button"
                aria-label={t('dialog-close')}
                aria-disabled={saving || undefined}
                onClick={close}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="lmb">{body}</div>
            <div className="lmf">
              {problem ? (
                <Problem>
                  {t(
                    problem === 'area'
                      ? 'area-check-failed'
                      : problem === 'limit'
                        ? 'address-limit'
                        : 'use-address-failed',
                  )}
                </Problem>
              ) : null}
              {view === 'list' ? (
                <>
                  <a className="lnk" href="/account/addresses">
                    {t('dialog-manage')}
                  </a>
                  <button className="btn" type="submit" disabled={!chosen}>
                    {t('dialog-use')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="btn ghost"
                    type="button"
                    aria-disabled={saving || undefined}
                    onClick={back}
                  >
                    {hasBook ? t('dialog-back') : td('cancel')}
                  </button>
                  {canSave ? (
                    <button className="btn" type="submit" aria-disabled={saving || undefined}>
                      {saving ? t('use-address-saving') : t('use-address')}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </form>
          {map ? (
            <DeliveryMap
              map={map}
              onFailed={() => setMapFailed(true)}
              areaName={area.areaName ?? td('our-area')}
              boundary={area.boundary}
              credit={area.outline?.credit}
              point={mapPoint}
              pin={
                view === 'list'
                  ? spot
                    ? 'view'
                    : 'none'
                  : // A typed address is not on the map: no pin stands for it, and a tap there does
                    // not take the typed address away.
                    view === 'manual'
                    ? 'none'
                    : draft.found
                      ? 'move'
                      : 'set'
              }
              outside={view === 'details' && place !== null && check.state === 'out'}
              accuracy={view === 'details' && draft.found?.origin === 'device'}
              onMove={(point) => pinAt(point, 'pin')}
            >
              <button
                className="iconbtn lmx"
                type="button"
                aria-label={t('dialog-close')}
                aria-disabled={saving || undefined}
                onClick={close}
              >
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

function centreOf(
  bounds: { north: number; south: number; west: number; east: number } | null | undefined,
): GeoPoint | null {
  return bounds
    ? { lat: (bounds.north + bounds.south) / 2, lng: (bounds.west + bounds.east) / 2 }
    : null;
}

function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <div className="lmerr" role="alert">
      <Icon name="info" />
      <span>{children}</span>
    </div>
  );
}
