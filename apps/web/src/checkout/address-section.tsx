'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { addressLine as savedLine, recipientName } from '../account/address-line.ts';
import { Icon } from '../icons/icon.tsx';
import type { CheckoutSource, SavedAddress } from '../storefront/types.ts';
import { AddressModal } from './address-modal.tsx';
import { AddressCard } from './address-picker.tsx';
import { emptyAddress, type AddressToSave, type SaveAnswer } from './new-address.ts';

/**
 * The checkout's Delivery address section: the chosen saved address as a card with Change, or, with
 * none saved, a message and one button. Both open the same modal (address-modal.tsx), so the buyer
 * never leaves the page to add an address.
 */
export function AddressSection({
  source,
  addresses,
  accountName,
  chosen,
  onChoice,
  onSave,
}: {
  readonly source: CheckoutSource;
  readonly addresses: readonly SavedAddress[];
  /** The signed-in buyer's name: the recipient's until they change it. */
  readonly accountName: string;
  /** The address the order goes to; undefined when none is saved. */
  readonly chosen: SavedAddress | undefined;
  readonly onChoice: (id: string) => void;
  /** Saves a new address to the address book and makes it the chosen one. */
  readonly onSave: (address: AddressToSave) => Promise<SaveAnswer>;
}) {
  const t = useTranslations('checkout');
  const heading = useId();
  const [open, setOpen] = useState(false);
  // Kept here, not in the modal: closing it by accident loses nothing the buyer typed.
  const [draft, setDraft] = useState(() => emptyAddress(accountName));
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
          draft={draft}
          onDraft={setDraft}
          saving={saving}
          onSaving={setSaving}
          onSave={async (address) => {
            const answer = await onSave(address);
            if (answer.ok) {
              setDraft(emptyAddress(accountName));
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
