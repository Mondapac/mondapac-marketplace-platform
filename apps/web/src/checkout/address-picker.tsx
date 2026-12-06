'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { Icon } from '../icons/icon.tsx';
import type { SavedAddress } from '../storefront/types.ts';
import { ltr } from '../i18n/bidi.ts';

// The checkout's address picker for a buyer with saved addresses: the chosen address as one card,
// and a dialog (a bottom sheet on a phone) to change it. The search shows from SEARCH_FROM
// addresses; the address book is capped far below where a plain list would hurt.

/** From how many saved addresses the dialog offers a search field. */
export const SEARCH_FROM = 6;

/** The saved addresses a search matches (name, street, suburb, postcode), in book order. */
export function matchAddresses(
  addresses: readonly SavedAddress[],
  query: string,
  region: string,
): readonly SavedAddress[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return addresses;
  return addresses.filter((a) => {
    const hay = `${recipientName(a)} ${savedLine(a, region)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The default address first, then the address book's order. */
export function orderAddresses(addresses: readonly SavedAddress[]): readonly SavedAddress[] {
  return [...addresses.filter((a) => a.isDefault), ...addresses.filter((a) => !a.isDefault)];
}

/** The chosen address as one card with its Change button. */
export function AddressCard({
  name,
  isDefault,
  line,
  phone,
  count,
  changeRef,
  onChange,
}: {
  readonly name: string;
  readonly isDefault: boolean;
  readonly line: string;
  readonly phone: string;
  readonly count: number;
  readonly changeRef: React.RefObject<HTMLButtonElement | null>;
  readonly onChange: () => void;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  return (
    <div className="pkc">
      <div className="pkcard">
        <Icon name="pin" />
        <div className="pktxt">
          <b>
            {name}
            {isDefault ? <span className="badge">{t('default')}</span> : null}
          </b>
          <span>{line}</span>
          <span>{ltr(phone, locale)}</span>
        </div>
        <button className="btn ghost small" type="button" ref={changeRef} onClick={onChange}>
          {t('change')}
        </button>
      </div>
      <small className="pknote">{t('address-count-note', { count })}</small>
    </div>
  );
}

/**
 * The dialog: pick one of the saved addresses (a radio group), or add a new one. `children` is
 * the new address form; `onUseNew` finishes it where there is no live save (the sample).
 */
export function AddressDialog({
  addresses,
  choice,
  region,
  saved,
  newReady,
  onUse,
  onUseNew,
  onClose,
  children,
}: {
  readonly addresses: readonly SavedAddress[];
  readonly choice: string;
  readonly region: string;
  /** Live: the new address is saved by the form's own button, and the dialog closes after it. */
  readonly saved: boolean;
  readonly newReady: boolean;
  readonly onUse: (id: string) => void;
  readonly onUseNew: () => void;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const ids = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'list' | 'add'>('list');
  const [pending, setPending] = useState(choice);
  const [query, setQuery] = useState('');
  const entered = useRef(choice);
  const ordered = useMemo(() => orderAddresses(addresses), [addresses]);
  const shown = matchAddresses(ordered, query, region);
  const searchable = addresses.length >= SEARCH_FROM;

  // A new address saved from the form is now the chosen one: the dialog is done.
  useEffect(() => {
    if (
      view === 'add' &&
      saved &&
      choice !== entered.current &&
      addresses.some((a) => a.id === choice)
    )
      onClose();
  }, [view, saved, choice, addresses, onClose]);

  useEffect(() => {
    const el = dialog.current;
    el?.querySelector<HTMLElement>(
      'input[type=search], input[type=radio]:checked, input[type=radio]',
    )?.focus({ preventScroll: true });
    const body = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = body;
    };
  }, [view]);

  // The rest of the page is inert while the dialog is open, so focus and screen readers stay in it.
  useEffect(() => {
    const others = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== root.current && !el.hasAttribute('inert'),
    );
    for (const el of others) el.setAttribute('inert', '');
    return () => {
      for (const el of others) el.removeAttribute('inert');
    };
  }, []);

  // In the add view Escape and the scrim go back to the list, so what was typed is not lost.
  const back = () => (view === 'add' ? setView('list') : onClose());

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      back();
      return;
    }
    if (event.key !== 'Tab' || !dialog.current) return;
    const focusable = [
      ...dialog.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]'),
    ].filter(
      (el) =>
        !el.hasAttribute('disabled') &&
        !el.hasAttribute('readonly') &&
        el.getClientRects().length > 0,
    );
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

  const title = view === 'add' ? t('dialog-add-title') : t('dialog-title');
  return createPortal(
    <div className="pkw" ref={root}>
      <div className="pkscrim" onClick={back} />
      <div className="pkbox">
        <div
          className="pkdlg"
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${ids}-title`}
          onKeyDown={onKey}
        >
          <div className="pkh">
            <h2 id={`${ids}-title`}>{title}</h2>
            <button
              className="iconbtn"
              type="button"
              aria-label={t('dialog-close')}
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>
          {view === 'list' ? (
            <>
              <div className="pkb">
                {searchable ? (
                  <div className="fld">
                    <label htmlFor={`${ids}-q`}>{t('dialog-search')}</label>
                    <input
                      id={`${ids}-q`}
                      type="search"
                      autoComplete="off"
                      placeholder={t('dialog-search-placeholder')}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </div>
                ) : null}
                <button className="pkadd" type="button" onClick={() => setView('add')}>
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
                        {recipientName(a)}
                        {a.isDefault ? <span className="badge">{t('default')}</span> : null}
                      </b>
                      <span>{savedLine(a, region)}</span>
                      <span>{ltr(a.phone, locale)}</span>
                    </label>
                  ))}
                </div>
                <p className="acst" role="status">
                  {shown.length === 0 ? t('dialog-no-match') : null}
                </p>
              </div>
              <div className="pkf">
                <a className="lnk" href="/account/addresses">
                  {t('dialog-manage')}
                </a>
                <button
                  className="btn"
                  type="button"
                  disabled={!addresses.some((a) => a.id === pending)}
                  onClick={() => {
                    onUse(pending);
                    onClose();
                  }}
                >
                  {t('dialog-use')}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="pkb">{children}</div>
              <div className="pkf">
                <button className="btn ghost" type="button" onClick={() => setView('list')}>
                  {t('dialog-back')}
                </button>
                {saved ? null : (
                  <button className="btn" type="button" disabled={!newReady} onClick={onUseNew}>
                    {t('dialog-use')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
