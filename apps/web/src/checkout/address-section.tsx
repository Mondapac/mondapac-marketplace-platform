'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type SetStateAction } from 'react';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { Icon } from '../icons/icon.tsx';
import type { CheckoutSource, SavedAddress } from '../storefront/types.ts';
import { AddressModal } from './address-modal.tsx';
import { AddressCard } from './address-picker.tsx';
import {
  emptyAddress,
  type AddressToSave,
  type NewAddress,
  type SaveAnswer,
} from './new-address.ts';

/**
 * The new address a buyer is adding. The page keeps it, so it outlives the modal and a log-in again
 * after the session ended; another account never sees it.
 */
export function useAddressDraft(
  buyer: { readonly email: string; readonly fullName: string } | null,
) {
  const [kept, setKept] = useState<{ readonly email: string; readonly draft: NewAddress } | null>(
    null,
  );
  const email = buyer?.email ?? '';
  const of = (held: typeof kept): NewAddress =>
    held !== null && held.email === email ? held.draft : emptyAddress(buyer?.fullName ?? '');
  const setDraft = (next: SetStateAction<NewAddress>) =>
    setKept((held) => ({ email, draft: typeof next === 'function' ? next(of(held)) : next }));
  return { draft: of(kept), setDraft, clear: () => setKept(null) };
}

/**
 * The checkout's Delivery address section: the chosen saved address as a card with Change, or, with
 * none saved, a message and one button. Both open the same modal (address-modal.tsx), so the buyer
 * never leaves the page to add an address.
 */
export function AddressSection({
  source,
  addresses,
  newAddress,
  chosen,
  onChoice,
  onSave,
}: {
  readonly source: CheckoutSource;
  readonly addresses: readonly SavedAddress[];
  /** The address being added; it starts with the signed-in buyer's name. */
  readonly newAddress: ReturnType<typeof useAddressDraft>;
  /** The address the order goes to; undefined when none is saved. */
  readonly chosen: SavedAddress | undefined;
  readonly onChoice: (id: string) => void;
  /** Saves a new address to the address book and makes it the chosen one. */
  readonly onSave: (address: AddressToSave) => Promise<SaveAnswer>;
}) {
  const t = useTranslations('checkout');
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // Once the modal is gone (the page is no longer inert) its button takes the focus: the message's,
  // or the new address's Change.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const area = source.serviceArea.name;
  return (
    <section className="cks" id="checkout-address" aria-labelledby={heading}>
      <h2 id={heading} tabIndex={-1}>
        {t('address')}
      </h2>
      {chosen ? (
        <AddressCard
          name={recipientName(chosen)}
          isDefault={chosen.isDefault}
          line={savedLine(chosen)}
          phone={chosen.phone}
          count={addresses.length}
          changeRef={opener}
          onChange={() => setOpen(true)}
        />
      ) : (
        <div className="adnone">
          <Icon name="pin" />
          <b>{t('no-address')}</b>
          <p>{t('no-address-body')}</p>
          <button
            className="btn"
            type="button"
            ref={opener}
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            <Icon name="plus" />
            {t('add-address')}
          </button>
          <small>
            {area === null ? t('new-address-note-unnamed') : t('new-address-note', { area })}
          </small>
        </div>
      )}
      {open ? (
        <AddressModal
          source={source}
          addresses={addresses}
          choice={chosen?.id ?? null}
          draft={newAddress.draft}
          onDraft={newAddress.setDraft}
          saving={saving}
          onSaving={setSaving}
          onSave={async (address) => {
            const answer = await onSave(address);
            if (answer.ok) {
              newAddress.clear();
              setOpen(false);
            }
            return answer;
          }}
          onUse={onChoice}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </section>
  );
}
