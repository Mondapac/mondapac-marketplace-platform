import type { BenefitKey } from '../library/benefits';
import { benefitPiece, parseBenefitValue } from '../library/benefits';
import type { PieceContext } from '../library/piece';
import type { BenefitUse } from '../version-content';

// A member of two programs may have the same kind of benefit twice (membership plan v5.2 section 3):
// the better one applies, the two are never added up. "Better" is said here for each piece, field by
// field in this order: the first field that differs decides, and one whole value wins, so a member
// never gets a mix that no plan gives.

export type Better = readonly {
  readonly field: string;
  /** `listed`: the option earlier in `order` is better. */
  readonly prefer: 'high' | 'low' | 'listed';
  readonly order?: readonly string[];
}[];

const high = (...fields: string[]): Better => fields.map((field) => ({ field, prefer: 'high' }));

/** What is better for the member, for each benefit. */
export const BETTER: Readonly<Record<BenefitKey, Better>> = {
  'assistant.seller': high(
    'enabled',
    'messagesPerMonth',
    'features',
    'filesPerMonth',
    'rowsPerFile',
    'dailySpendCapMicroUsd',
  ),
  'catalog.photo-studio': [
    { field: 'cutoutMode', prefer: 'listed', order: ['automatic', 'manual', 'off'] },
    ...high('cutoutsPerMonth'),
  ],
  'commission.rate': [{ field: 'rateBps', prefer: 'low' }],
  'store.limits': high('products', 'teamMembers', 'locations'),
  'delivery.free': [{ field: 'minimum', prefer: 'low' }, ...high('perMonth')],
  'delivery.discount': [
    ...high('rateBps'),
    { field: 'when', prefer: 'listed', order: ['always', 'below-free-delivery'] },
  ],
  'wallet.member-day': high('rateBps', 'perOrder', 'weekdays'),
  'promotions.coupon-pack': [
    ...high('amount', 'count'),
    { field: 'minOrder', prefer: 'low' },
    ...high('validDays'),
  ],
};

/** A field as a number to compare; null in an optional field is "no limit". */
function sizeOf(value: unknown): number {
  if (value === null || value === undefined) return Infinity;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (Array.isArray(value)) return value.length;
  return (value as { readonly amountMinor: number }).amountMinor;
}

/** Above 0 when `a` is better for the member than `b`; both are parsed values of `key`. */
export function compareBenefit(
  key: BenefitKey,
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
): number {
  for (const { field, prefer, order } of BETTER[key]) {
    const [left, right] =
      prefer === 'listed'
        ? [-order!.indexOf(a[field] as string), -order!.indexOf(b[field] as string)]
        : [sizeOf(a[field]), sizeOf(b[field])];
    if (left !== right) return (left > right ? 1 : -1) * (prefer === 'low' ? -1 : 1);
  }
  return 0;
}

export interface GivenBenefit<S> {
  readonly key: BenefitKey;
  readonly value: Readonly<Record<string, unknown>>;
  /** Where it comes from. */
  readonly from: S;
}

/**
 * The benefits of several plans as one list, in the order they are first given. A piece that does not
 * work yet (`planned`) and a value that no longer parses are not given.
 */
export function bestBenefits<S>(
  given: readonly { readonly benefits: readonly BenefitUse[]; readonly from: S }[],
  context: PieceContext,
): readonly GivenBenefit<S>[] {
  const best = new Map<BenefitKey, GivenBenefit<S>>();
  for (const { benefits, from } of given) {
    for (const { key: raw, value: stored } of benefits) {
      const piece = benefitPiece(raw);
      if (piece?.state !== 'available') continue;
      const parsed = parseBenefitValue(piece, stored, '', context);
      if (!parsed.ok) continue;
      const key = piece.key as BenefitKey;
      const held = best.get(key);
      if (held === undefined || compareBenefit(key, parsed.value, held.value) > 0) {
        best.set(key, { key, value: parsed.value, from });
      }
    }
  }
  return [...best.values()];
}
