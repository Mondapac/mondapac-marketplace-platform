import type { ShipTo } from './order';

// Whether two delivery contacts look like one household (marketing 3.2, R16). Only the three
// answers below leave the module; the addresses and the numbers never do. "Same" sends a reward to
// a person, never to a refusal, so spellings are read generously.

export type ContactMatch = 'same' | 'different' | 'unknown';

export interface ContactMatches {
  readonly address: ContactMatch;
  readonly phone: ContactMatch;
}

/** The last digits that tell two numbers apart, without a country code or a trunk zero. */
const PHONE_COMPARED_DIGITS = 8;

/**
 * Words that only say what the number beside them is. "Apartment 2" and "Unit 2" are one home, so
 * they are left out of the comparison; their numbers are not.
 */
const UNIT_WORDS: ReadonlySet<string> = new Set([
  'unit',
  'apartment',
  'apt',
  'flat',
  'suite',
  'level',
  'lvl',
  'floor',
  'u',
  'l',
]);

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const letterOrDigit = (value: string) => fold(value).replace(/[^\p{L}\p{N}]/gu, '');

/** Whether a shorter word abbreviates a longer one ("st" and "street", "rd" and "road"). */
function abbreviates(short: string, long: string): boolean {
  if (short[0] !== long[0]) return false;
  let from = 0;
  for (const letter of short) {
    const at = long.indexOf(letter, from);
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}
const contains = (a: string, b: string) =>
  a.length <= b.length ? b.startsWith(a) : a.startsWith(b);
const sameWord = (a: string, b: string) =>
  a.length <= b.length ? abbreviates(a, b) : abbreviates(b, a);

/**
 * One street address: the numbers and the words of the shorter one are all in the other, so a unit
 * or level somebody left out or made up still reads as the same place; two units do not.
 */
function sameAddress(a: ShipTo, b: ShipTo): boolean {
  if (a.countryCode !== b.countryCode) return false;
  // Some countries extend a postcode ("94105-1234"); the short form is the same area.
  if (!contains(letterOrDigit(a.postcode), letterOrDigit(b.postcode))) return false;
  const parts = ({ line1, line2 }: ShipTo) => {
    const street = fold(`${line1} ${line2 ?? ''}`);
    const words = street.match(/\p{L}+/gu) ?? [];
    const named = words.filter((word) => !UNIT_WORDS.has(word));
    return {
      numbers: new Set(street.match(/\p{N}+/gu) ?? []),
      words: named.length > 0 ? named : words,
    };
  };
  const [left, right] = [parts(a), parts(b)];
  const [some, all] =
    left.numbers.size <= right.numbers.size
      ? [left.numbers, right.numbers]
      : [right.numbers, left.numbers];
  if (some.size === 0 && all.size > 0) return false;
  if (![...some].every((number) => all.has(number))) return false;
  const [fewer, more] =
    left.words.length <= right.words.length ? [left.words, right.words] : [right.words, left.words];
  if (fewer.length === 0) return more.length === 0;
  return fewer.every((word) => more.some((other) => sameWord(word, other)));
}

/** One phone number, whatever stands before its last digits; null when one is too short to tell. */
function samePhone(a: string, b: string): boolean | null {
  const [left, right] = [a, b].map((value) => value.replace(/\D/g, ''));
  if (left!.length < PHONE_COMPARED_DIGITS || right!.length < PHONE_COMPARED_DIGITS) return null;
  return left!.slice(-PHONE_COMPARED_DIGITS) === right!.slice(-PHONE_COMPARED_DIGITS);
}

/**
 * `one` against each of `others`, where null is a contact that could not be read: `same` on any
 * match, `different` only when every one was compared, `unknown` otherwise.
 */
export function matchContacts(
  one: ShipTo | null,
  others: readonly (ShipTo | null)[],
): ContactMatches {
  if (one === null || others.length === 0) return { address: 'unknown', phone: 'unknown' };
  const answer = (same: (other: ShipTo) => boolean | null): ContactMatch => {
    const answers = others.map((other) => (other === null ? null : same(other)));
    if (answers.includes(true)) return 'same';
    return answers.includes(null) ? 'unknown' : 'different';
  };
  return {
    address: answer((other) => sameAddress(one, other)),
    phone: answer((other) => samePhone(one.phone, other.phone)),
  };
}
