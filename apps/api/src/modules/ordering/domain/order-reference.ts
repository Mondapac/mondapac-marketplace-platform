// The order reference (owner decision 2026-11-29): the short code a buyer, a seller and support
// use for one order, in emails and on every page. It is stored on the order when it is placed,
// is unique within the Market (a unique index) and never changes.
//
// The code is 8 characters drawn uniformly from Crockford's base 32 alphabet (digits and capital
// letters without I, L, O and U, so it reads aloud and types back without confusion): 32^8, about
// 1.1 * 10^12 codes. It is random, so it says nothing about when the order was placed or how many
// orders the Market has. It is not a secret and never grants access: every page that shows an
// order still checks who may see it.
//
// Shown as `MP-XXXX-XXXX`; each seller's part of the order adds its position: `MP-XXXX-XXXX-2`.

/** The stored code's length, in characters. */
export const ORDER_REFERENCE_LENGTH = 8;

/** Crockford's base 32 alphabet: 0-9 and A-Z without I, L, O and U. */
export const ORDER_REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The stored code: exactly 8 characters of the alphabet. */
export type OrderReferenceCode = string & { readonly __orderReference: true };

const CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const PREFIX = 'MP';

/** A source of a whole number in `[0, maxExclusive)`; production passes a CSPRNG. */
export type ReferenceRandomInt = (maxExclusive: number) => number;

/** A fresh code: each character uniform over the alphabet. */
export function newOrderReference(randomInt: ReferenceRandomInt): OrderReferenceCode {
  let code = '';
  for (let i = 0; i < ORDER_REFERENCE_LENGTH; i += 1) {
    const index = randomInt(ORDER_REFERENCE_ALPHABET.length);
    if (!Number.isSafeInteger(index) || index < 0 || index >= ORDER_REFERENCE_ALPHABET.length) {
      throw new RangeError('The random source answered outside the alphabet');
    }
    code += ORDER_REFERENCE_ALPHABET[index];
  }
  return code as OrderReferenceCode;
}

/** Whether a stored value is a well-formed code (a row is checked when it is read). */
export function isOrderReferenceCode(value: unknown): value is OrderReferenceCode {
  return typeof value === 'string' && CODE.test(value);
}

/** The code as people see it: `MP-7K3D-9QXA`. */
export function formatOrderReference(code: OrderReferenceCode): string {
  return `${PREFIX}-${code.slice(0, 4)}-${code.slice(4)}`;
}

/** One seller's part of the order, by its position (1, 2, ...): `MP-7K3D-9QXA-2`. */
export function formatSellerOrderReference(code: OrderReferenceCode, position: number): string {
  if (!Number.isSafeInteger(position) || position < 1) {
    throw new RangeError('A seller order position is a whole number from 1');
  }
  return `${formatOrderReference(code)}-${position}`;
}

/** What someone typed to find an order: the code, and the seller part when one was given. */
export interface ParsedOrderReference {
  readonly code: OrderReferenceCode;
  readonly position: number | null;
}

const TYPED = /^(?:MP)?([0-9A-Z]{8})$/u;

/**
 * Reads a reference as a person types it: case, spaces and dashes do not matter, the `MP` prefix
 * is optional, and the letters Crockford reads as digits are taken as those digits (O as 0, I and
 * L as 1). A trailing seller part (`-2`) is kept apart. Null when it cannot be a reference, so a
 * search falls back to other fields. The text is never logged.
 */
export function parseOrderReference(text: unknown): ParsedOrderReference | null {
  if (typeof text !== 'string' || text.length > 40) return null;
  const upper = text.trim().toUpperCase();
  // The seller part is only ever after a separator: `MP-7K3D-9QXA-2`, `7K3D9QXA 2`.
  const parts = upper.split(/[\s-]+/u).filter((part) => part.length > 0);
  let position: number | null = null;
  let body = parts.join('');
  if (parts.length > 1) {
    const last = parts[parts.length - 1]!;
    if (/^[1-9][0-9]{0,2}$/u.test(last)) {
      const rest = parts.slice(0, -1).join('');
      if (TYPED.test(rest)) {
        position = Number(last);
        body = rest;
      }
    }
  }
  const match = TYPED.exec(body);
  if (match === null) return null;
  const code = match[1]!.replace(/O/gu, '0').replace(/[IL]/gu, '1');
  if (!CODE.test(code)) return null;
  return { code: code as OrderReferenceCode, position };
}

/**
 * What a reference box matched on: an order or seller order id (the canonical UUID text, as the
 * older emails and links carry it), or an order reference with an optional seller part.
 */
export type OrderReferenceMatch =
  | { readonly kind: 'id'; readonly id: string }
  | {
      readonly kind: 'reference';
      readonly code: OrderReferenceCode;
      readonly position: number | null;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Reads a reference box: an id of the right shape, else an order reference; null for neither. */
export function parseOrderReferenceMatch(text: unknown): OrderReferenceMatch | null {
  if (typeof text !== 'string') return null;
  const lower = text.trim().toLowerCase();
  if (UUID.test(lower)) return { kind: 'id', id: lower };
  const parsed = parseOrderReference(text);
  return parsed === null ? null : { kind: 'reference', ...parsed };
}
