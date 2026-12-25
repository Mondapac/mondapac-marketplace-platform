import type { BusinessFileContent } from './business-file-revision';

// Whether two business files look like one owner's (marketing plan PR 3.6): the same phone, contact
// email or address. A sign for a person to look at, never a proof. Pure.

export type OwnerContact = Pick<
  BusinessFileContent,
  'phone' | 'contactEmail' | 'address' | 'registeredAddress'
>;

/** The last digits of a phone: `0412 345 678` and `+61 412 345 678` are one number. */
const PHONE_DIGITS = 8;

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

const phoneOf = ({ phone }: OwnerContact): string | null => {
  const digits = phone.replace(/\D/g, '');
  return digits.length < PHONE_DIGITS ? null : digits.slice(-PHONE_DIGITS);
};

const emailOf = ({ contactEmail }: OwnerContact): string | null =>
  contactEmail === null ? null : contactEmail.normalize('NFKC').trim().toLowerCase() || null;

/** The operating and the registered address, each in one form that ignores case and punctuation. */
const addressesOf = ({ address, registeredAddress }: OwnerContact): readonly string[] =>
  [address, registeredAddress].flatMap((one) => {
    if (one === null) return [];
    const text = Object.keys(one)
      .sort()
      .map((key) => plain(one[key] ?? ''))
      .filter((part) => part !== '')
      .join('/');
    return text === '' ? [] : [text];
  });

export function looksLikeOneOwner(first: OwnerContact, second: OwnerContact): boolean {
  const same = (read: (contact: OwnerContact) => string | null) =>
    read(first) !== null && read(first) === read(second);
  if (same(phoneOf) || same(emailOf)) return true;
  const theirs = addressesOf(second);
  return addressesOf(first).some((one) => theirs.includes(one));
}
