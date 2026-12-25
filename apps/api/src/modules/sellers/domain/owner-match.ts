import type { BusinessFileContent } from './business-file-revision';

// Whether two business files look like one owner's (marketing plan PR 3.6): the same phone, contact
// email or address. A sign for a person to look at, never a proof. Pure.

export type OwnerContact = Pick<
  BusinessFileContent,
  'phone' | 'contactEmail' | 'address' | 'registeredAddress'
>;

/** The last digits of a phone: `0412 345 678` and `+61 412 345 678` are one number. */
const PHONE_DIGITS = 8;

const phoneOf = ({ phone }: OwnerContact): string | null => {
  const digits = phone.replace(/\D/g, '');
  return digits.length < PHONE_DIGITS ? null : digits.slice(-PHONE_DIGITS);
};

/** Without the tag after a `+`: `amina+shop@` is the mailbox of `amina@`. */
const emailOf = ({ contactEmail }: OwnerContact): string | null =>
  contactEmail === null
    ? null
    : contactEmail
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/\+[^@]*@/, '@') || null;

/**
 * The operating and the registered address in a form that survives another spelling (`King St`, `12
 * King Street`): every number in it and its first word that is not the kind of its unit. An address without a number is taken whole.
 */
const UNIT_WORDS: readonly string[] = ['unit', 'shop', 'suite', 'level', 'floor', 'flat'];
const addressesOf = ({ address, registeredAddress }: OwnerContact): readonly string[] =>
  [address, registeredAddress].flatMap((one) => {
    if (one === null) return [];
    const text = Object.keys(one)
      .sort()
      .map((key) => (one[key] ?? '').normalize('NFKC').toLowerCase())
      .join(' ');
    const numbers = text.match(/\p{N}+/gu)?.sort() ?? [];
    const words = (text.match(/\p{L}{3,}/gu) ?? []).filter((word) => !UNIT_WORDS.includes(word));
    if (words.length === 0) return [];
    return [[...numbers, ...(numbers.length > 0 ? words.slice(0, 1) : words)].join('/')];
  });

export function looksLikeOneOwner(first: OwnerContact, second: OwnerContact): boolean {
  const same = (read: (contact: OwnerContact) => string | null) =>
    read(first) !== null && read(first) === read(second);
  if (same(phoneOf) || same(emailOf)) return true;
  const theirs = addressesOf(second);
  return addressesOf(first).some((one) => theirs.includes(one));
}
