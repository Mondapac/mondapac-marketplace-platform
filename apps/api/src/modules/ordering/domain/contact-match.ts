import type { ShipTo } from './order';

// Whether two delivery contacts look like one household (marketing 3.2, R16). Only the three
// answers below leave the module; the addresses and the numbers never do. "Same" sends a reward to
// a person, never to a refusal, so spellings are read generously.

export type ContactMatch = 'same' | 'different' | 'unknown';

export interface ContactMatches {
  readonly address: ContactMatch;
  readonly phone: ContactMatch;
}

/** The fewest digits two numbers must share at their end to be one number. */
const PHONE_MIN_DIGITS = 8;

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
const sameWord = (a: string, b: string) =>
  a.length <= b.length ? abbreviates(a, b) : abbreviates(b, a);

/** One street address: the same numbers, and every word of the shorter one is in the other. */
function sameAddress(a: ShipTo, b: ShipTo): boolean {
  if (a.countryCode !== b.countryCode) return false;
  if (letterOrDigit(a.postcode) !== letterOrDigit(b.postcode)) return false;
  const parts = ({ line1, line2 }: ShipTo) => {
    const street = fold(`${line1} ${line2 ?? ''}`);
    return {
      numbers: [...new Set(street.match(/\p{N}+/gu) ?? [])].sort().join(' '),
      words: street.match(/\p{L}+/gu) ?? [],
    };
  };
  const [left, right] = [parts(a), parts(b)];
  if (left.numbers !== right.numbers) return false;
  const [fewer, more] =
    left.words.length <= right.words.length ? [left.words, right.words] : [right.words, left.words];
  if (fewer.length === 0) return more.length === 0;
  return fewer.every((word) => more.some((other) => sameWord(word, other)));
}

/** One phone number, written with or without its country code. */
function samePhone(a: string, b: string): boolean {
  const digits = (value: string) => value.replace(/\D/g, '').replace(/^0+/, '');
  const [left, right] = [digits(a), digits(b)];
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length >= PHONE_MIN_DIGITS && long.endsWith(short);
}

/** `one` against each of `others`: `same` on any match, `unknown` when nothing can be compared. */
export function matchContacts(one: ShipTo | null, others: readonly ShipTo[]): ContactMatches {
  if (one === null || others.length === 0) return { address: 'unknown', phone: 'unknown' };
  const answer = (same: (other: ShipTo) => boolean) => (others.some(same) ? 'same' : 'different');
  return {
    address: answer((other) => sameAddress(one, other)),
    phone: answer((other) => samePhone(one.phone, other.phone)),
  };
}
