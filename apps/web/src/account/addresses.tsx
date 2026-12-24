'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import type {
  AreaCheckSource,
  DeliveryLocatorSource,
  Place,
  SavedAddress,
} from '../storefront/types.ts';
import { AccountEmpty, AccountFrame } from './account-area.tsx';
import { addressLine, recipientName } from './address-line.ts';
import { useAccount, type SaveOutcome } from './account-state.tsx';
import { AcField } from './fields.tsx';
import { takeAddressPrefill, type AddressPrefill } from '../delivery/address-prefill.ts';
import { ltr } from '../i18n/bidi.ts';
import { deliveryAreaFor } from '../checkout/actions.ts';
import { askArea, useAreaCheck, useAreaStates } from '../delivery/area-check.ts';
import { AddressSearchField, useAddressSearch } from '../delivery/address-search.tsx';
import { liveLookup, sampleLookup } from '../delivery/lookup.ts';

/** What the Add form's address search needs of the Deliver to modal's lookup. */
export type AddressFinder = Pick<DeliveryLocatorSource, 'addresses' | 'suburbs'> & {
  readonly live: boolean;
};

/** The address search's last outcome, shown under the box. */
type Fill = 'idle' | 'busy' | 'filled' | 'no-street' | 'failed';

interface Draft {
  readonly firstName: string;
  readonly lastName: string;
  readonly street: string;
  readonly suburb: string;
  /** Saved only when the postcode check does not say the region. */
  readonly region: string;
  readonly postcode: string;
  readonly phone: string;
}

function draftOf(address: SavedAddress | null, prefill: AddressPrefill | null = null): Draft {
  return {
    firstName: address?.firstName ?? '',
    lastName: address?.lastName ?? '',
    street: address?.street ?? prefill?.street ?? '',
    suburb: address?.suburb ?? prefill?.suburb ?? '',
    region: address?.region ?? '',
    postcode: address?.postcode ?? prefill?.postcode ?? '',
    phone: address?.phone ?? '',
  };
}

/** The body field the API names in a refusal, as the form's field. */
const DRAFT_OF_PATH: Readonly<Record<string, keyof Draft>> = {
  recipientFirstName: 'firstName',
  recipientLastName: 'lastName',
  line1: 'street',
  suburb: 'suburb',
  region: 'region',
  postcode: 'postcode',
  phone: 'phone',
};

/**
 * Addresses: the address book with Add, Edit, Make default and Delete (asked first). An address
 * outside the delivery area can be saved; it is marked and a notice says so (handoffs/account.md).
 */
export function AccountAddresses({ finder }: { readonly finder?: AddressFinder } = {}) {
  const t = useTranslations('account');
  const locale = useLocale();
  const { addresses, source, makeDefault, deleteAddress } = useAccount();
  const area = source.serviceArea.name;
  const areaStateOf = useAreaStates(
    source,
    addresses.map((a) => a.postcode),
  );
  const [editing, setEditing] = useState<string | null>(null);
  // An address the buyer chose to save from the Deliver to modal opens the Add form, filled in.
  const [prefill, setPrefill] = useState<AddressPrefill | null>(null);
  useEffect(() => {
    const waiting = takeAddressPrefill();
    if (waiting) {
      setPrefill(waiting);
      setEditing('new');
    }
  }, []);
  const [deleting, setDeleting] = useState<string | null>(null);
  // A delete or make-default the API could not do.
  const [failed, setFailed] = useState(false);
  const change = (outcome: Promise<SaveOutcome>, done?: () => void) => {
    setFailed(false);
    void outcome.then((result) => {
      if (result.ok) done?.();
      else setFailed(true);
    });
  };
  // After the delete question closes, focus goes to this control (by id) instead of the page.
  const [focusTo, setFocusTo] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!focusTo) return;
    document.getElementById(focusTo)?.focus({ preventScroll: true });
    setFocusTo(null);
  }, [focusTo]);
  const addButton = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useLayoutEffect(() => {
    if (editing === null && back.current) addButton.current?.focus({ preventScroll: true });
    back.current = editing !== null;
  }, [editing]);

  if (editing !== null)
    return (
      <AccountFrame title={t('titles.addresses')}>
        <AddressForm
          source={source}
          finder={finder}
          address={addresses.find((a) => a.id === editing) ?? null}
          prefill={editing === 'new' ? prefill : null}
          onDone={() => {
            setPrefill(null);
            setEditing(null);
          }}
        />
      </AccountFrame>
    );

  return (
    <AccountFrame title={t('titles.addresses')}>
      <div className="ac-row">
        <p className="ac-note ac-grow">
          <Icon name="info" />
          <span>
            {area === null ? t('addresses.area-note-unnamed') : t('addresses.area-note', { area })}
          </span>
        </p>
        <button
          ref={addButton}
          id="address-add"
          className="btn"
          type="button"
          onClick={() => setEditing('new')}
        >
          {t('addresses.add')}
        </button>
      </div>
      {failed ? (
        <p className="ac-note ac-warn" role="alert">
          <Icon name="info" />
          <span>{t('addresses.failed')}</span>
        </p>
      ) : null}
      {addresses.length === 0 ? (
        <AccountEmpty icon="pin" title={t('addresses.none')}>
          <p>{t('addresses.none-body')}</p>
        </AccountEmpty>
      ) : (
        <div className="ac-addr">
          {addresses.map((a, i) => (
            <article
              className={a.isDefault ? 'ac-ad def' : 'ac-ad'}
              key={a.id}
              aria-label={recipientName(a)}
            >
              <div className="ac-row">
                <b>{recipientName(a)}</b>
                {a.isDefault ? <span className="ac-badge ok">{t('addresses.default')}</span> : null}
              </div>
              <span>{addressLine(a)}</span>
              <span>{ltr(a.phone, locale)}</span>
              {areaStateOf(a.postcode) === 'out' ? (
                <span className="ac-badge wait ac-start">{t('addresses.outside')}</span>
              ) : areaStateOf(a.postcode) === 'failed' ? (
                <small>{t('addresses.area-unchecked')}</small>
              ) : null}
              {deleting === a.id ? (
                <div
                  className="ac-confirm"
                  role="alertdialog"
                  aria-label={t('addresses.delete-title')}
                >
                  <b>{t('addresses.delete-title')}</b>
                  <div className="ac-acts">
                    <button
                      className="btn ghost ac-danger"
                      type="button"
                      onClick={() => {
                        const next = addresses[i + 1] ?? addresses[i - 1];
                        change(deleteAddress(a.id), () => {
                          setDeleting(null);
                          setFocusTo(next ? `address-delete-${next.id}` : 'address-add');
                        });
                      }}
                    >
                      {t('addresses.delete')}
                    </button>
                    <button
                      className="btn"
                      type="button"
                      autoFocus
                      onClick={() => {
                        setDeleting(null);
                        setFocusTo(`address-delete-${a.id}`);
                      }}
                    >
                      {t('addresses.keep')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="ac-acts">
                  <button
                    className="lnk"
                    type="button"
                    aria-label={t('addresses.edit-label', { name: recipientName(a) })}
                    onClick={() => setEditing(a.id)}
                  >
                    {t('addresses.edit')}
                  </button>
                  {a.isDefault ? null : (
                    <button
                      className="lnk"
                      type="button"
                      aria-label={t('addresses.make-default-label', { name: recipientName(a) })}
                      onClick={() => change(makeDefault(a.id))}
                    >
                      {t('addresses.make-default')}
                    </button>
                  )}
                  <button
                    id={`address-delete-${a.id}`}
                    className="lnk"
                    type="button"
                    aria-label={t('addresses.delete-label', { name: recipientName(a) })}
                    onClick={() => setDeleting(a.id)}
                  >
                    {t('addresses.delete')}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </AccountFrame>
  );
}

function AddressForm({
  source,
  finder,
  address,
  prefill = null,
  onDone,
}: {
  /** Who answers for a postcode, and the open areas' names. */
  readonly source: AreaCheckSource;
  /** The address search above the street; none without it. */
  readonly finder?: AddressFinder | undefined;
  readonly address: SavedAddress | null;
  /** Street, suburb and postcode chosen in the Deliver to modal, for a new address. */
  readonly prefill?: AddressPrefill | null;
  readonly onDone: () => void;
}) {
  const t = useTranslations('account.addresses');
  const { saveAddress } = useAccount();
  const [draft, setDraft] = useState<Draft>(() => draftOf(address, prefill));
  const [tries, setTries] = useState(0);
  const tried = tries > 0;
  const form = useRef<HTMLFormElement>(null);
  // A refused save takes the keyboard to the first field to fix.
  useLayoutEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  // Opened from Deliver to: the buyer arrives on a new page, so focus goes to the first field
  // left to fill (the name), not the page top.
  useLayoutEffect(() => {
    if (!prefill) return;
    const empty = [...(form.current?.querySelectorAll<HTMLInputElement>('input') ?? [])].find(
      (field) => !field.readOnly && field.value === '',
    );
    empty?.focus();
    // Only on opening.
  }, []);
  const [problem, setProblem] = useState<SaveOutcome | null>(null);
  const [pending, setPending] = useState(false);
  const set = (key: keyof Draft) => (text: string) => setDraft({ ...draft, [key]: text });
  const missing = (key: 'firstName' | 'lastName' | 'street' | 'suburb' | 'phone') =>
    tried && draft[key].trim() === '' ? t(`missing.${key}`) : undefined;
  // Fields the API refused (live), by form field.
  const refused = (key: keyof Draft) =>
    problem && !problem.ok && problem.fields.some((f) => DRAFT_OF_PATH[f.path] === key)
      ? t('field-bad')
      : undefined;
  const postcode = draft.postcode.trim();
  const postcodeError =
    tried && !/^\d{4}$/.test(postcode) ? t('postcode-bad') : refused('postcode');
  const whole = /^\d{4}$/.test(postcode);
  const area = source.serviceArea.name;
  // The postcode says the region; only when the platform cannot tell it does the buyer type it.
  const check = useAreaCheck(source, postcode);
  const regionAsked = whole && check.region === null && check.state !== 'checking';
  const areaNote = !whole
    ? null
    : check.state === 'failed'
      ? t('postcode-unchecked')
      : check.state !== 'out'
        ? null
        : area === null
          ? t('postcode-outside-unnamed', { postcode })
          : t('postcode-outside', { postcode, area });

  const lookup = useMemo(
    () =>
      finder?.live
        ? liveLookup({ fetch: (input, init) => fetch(input, init), area: deliveryAreaFor })
        : sampleLookup({ addresses: finder?.addresses ?? [], suburbs: finder?.suburbs ?? [] }),
    [finder],
  );
  const [fill, setFill] = useState<Fill>('idle');
  const fillTicket = useRef(0);
  const fillFrom = (place: Place) =>
    setDraft((before) => ({
      ...before,
      ...(place.street ? { street: place.street } : {}),
      suburb: place.suburb,
      region: place.region,
      postcode: place.postcode,
    }));
  // A picked address fills street, suburb and postcode; every field stays editable. A street
  // address is asked again as Mapbox's storable answer first (the search itself is temporary);
  // a suburb or postcode fills only those two and sends the buyer to the street field.
  const found = useAddressSearch({
    lookup,
    live: finder?.live === true,
    onPick: (place) => {
      const ticket = ++fillTicket.current;
      if (!place.street) {
        fillFrom(place);
        setFill('no-street');
        form.current?.querySelector<HTMLElement>('input[autocomplete="address-line1"]')?.focus();
        return;
      }
      setFill('busy');
      void lookup.keep(place).then((kept) => {
        if (ticket !== fillTicket.current) return;
        if (!kept) setFill('failed');
        else {
          fillFrom(kept);
          setFill('filled');
        }
      });
    },
  });
  const fillNote = fill === 'idle' ? null : t(`search-${fill === 'busy' ? 'filling' : fill}`);

  return (
    <section className="ac-card" aria-labelledby="address-form">
      <h2 id="address-form">{address ? t('edit-title') : t('add')}</h2>
      <form
        className="ac-f"
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const required: (keyof Draft)[] = ['firstName', 'lastName', 'street', 'suburb', 'phone'];
          if (required.some((k) => draft[k].trim() === '') || !/^\d{4}$/.test(postcode)) {
            setTries(tries + 1);
            return;
          }
          setPending(true);
          setProblem(null);
          const save = async () => {
            // Sent before the postcode was answered: its region is still needed.
            const { region } = check.state === 'checking' ? await askArea(source, postcode) : check;
            return saveAddress({
              id: address?.id ?? '',
              firstName: draft.firstName.trim(),
              lastName: draft.lastName.trim(),
              street: draft.street.trim(),
              line2: address?.line2 ?? null,
              suburb: draft.suburb.trim(),
              region: region ?? (draft.region.trim() || null),
              postcode,
              phone: draft.phone.trim(),
              deliveryNotes: address?.deliveryNotes ?? null,
              isDefault: address?.isDefault ?? false,
            });
          };
          void save().then((result) => {
            setPending(false);
            if (result.ok) onDone();
            else {
              setProblem(result);
              // The fields the API refused take the keyboard, as a refused local check does.
              setTries((n) => n + 1);
            }
          });
        }}
      >
        <div className="ac-f2">
          <AcField
            label={t('first-name')}
            autoComplete="given-name"
            value={draft.firstName}
            onText={set('firstName')}
            error={missing('firstName') ?? refused('firstName')}
            autoFocus
          />
          <AcField
            label={t('last-name')}
            autoComplete="family-name"
            value={draft.lastName}
            onText={set('lastName')}
            error={missing('lastName') ?? refused('lastName')}
          />
        </div>
        {finder ? (
          <div className="ac-find">
            <AddressSearchField search={found} label={t('search')} />
            {fillNote ? (
              <p
                className={fill === 'filled' || fill === 'busy' ? 'ac-note' : 'ac-note ac-warn'}
                role="status"
              >
                <Icon name="info" />
                <span>{fillNote}</span>
              </p>
            ) : null}
          </div>
        ) : null}
        <AcField
          label={t('street')}
          autoComplete="address-line1"
          value={draft.street}
          onText={set('street')}
          error={missing('street') ?? refused('street')}
        />
        <div className="ac-f2">
          <AcField
            label={t('suburb')}
            autoComplete="address-level2"
            value={draft.suburb}
            onText={set('suburb')}
            error={missing('suburb') ?? refused('suburb')}
          />
          {regionAsked ? (
            <AcField
              label={t('state')}
              autoComplete="address-level1"
              value={draft.region}
              onText={set('region')}
              error={refused('region') === undefined ? undefined : t('missing.region')}
            />
          ) : (
            <AcField
              label={t('state')}
              value={check.region ?? ''}
              readOnly
              hint={t('state-hint')}
            />
          )}
          <AcField
            label={t('postcode')}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={4}
            value={draft.postcode}
            onText={set('postcode')}
            error={postcodeError}
          />
        </div>
        {areaNote ? (
          <p className="ac-note ac-warn" role="status">
            <Icon name="info" />
            <span>{areaNote}</span>
          </p>
        ) : null}
        <AcField
          label={t('mobile')}
          autoComplete="tel"
          inputMode="tel"
          value={draft.phone}
          onText={set('phone')}
          hint={t('mobile-hint')}
          error={missing('phone') ?? refused('phone')}
        />
        {problem && !problem.ok ? (
          <p className="ac-note ac-warn" role="alert">
            <Icon name="info" />
            <span>{t(problem.reason === 'limit' ? 'limit' : 'failed')}</span>
          </p>
        ) : null}
        <div className="ac-acts">
          <button className="btn" type="submit" disabled={pending}>
            {t('save')}
          </button>
          <button className="btn ghost" type="button" onClick={onDone}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </section>
  );
}
