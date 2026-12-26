'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { RefObject } from 'react';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { Icon } from '../icons/icon.tsx';
import type { SavedAddress } from '../storefront/types.ts';
import { isolate, ltr } from '../i18n/bidi.ts';

// The checkout's saved addresses: the chosen one as a card, and how the address modal
// (address-modal.tsx) orders and searches them. The address book is capped far below where a plain
// list would hurt.

/** From how many saved addresses the modal offers a search field. */
export const SEARCH_FROM = 6;

/** The saved addresses a search matches (name, street, suburb, postcode), in book order. */
export function matchAddresses(
  addresses: readonly SavedAddress[],
  query: string,
): readonly SavedAddress[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return addresses;
  return addresses.filter((a) => {
    const hay = `${recipientName(a)} ${savedLine(a)}`.toLowerCase();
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
  readonly changeRef: RefObject<HTMLButtonElement | null>;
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
            {isolate(name, locale)}
            {isDefault ? <span className="badge">{t('default')}</span> : null}
          </b>
          <span>{isolate(line, locale)}</span>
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
