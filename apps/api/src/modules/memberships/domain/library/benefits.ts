import {
  ASSISTANT_FEATURES,
  ASSISTANT_LIMITS,
  CUTOUT_MODES,
  isEntitlementKey,
  parseEntitlementValue,
  PHOTO_STUDIO_LIMITS,
  WHEN_LIMIT_REACHED,
} from '../entitlements';
import {
  MONEY_MAX_MINOR,
  parsePieceValue,
  type ParsedPiece,
  type Piece,
  type PieceContext,
} from './piece';

// The benefits of the plan library (membership plan v5.2 section 3). The two entitlement keys of M1
// are the ones that work today and keep their own parsers; the others are `planned` and may only sit
// in a draft until the module that carries them out reads them. Every number here is a bound; the
// value a plan gives is data. Commission has no floor (owner decision, 23 Dec 2026).

export interface BenefitPiece extends Piece {
  /** Who pays for it; `none` when it costs nobody an amount per order. */
  readonly payer: 'platform' | 'seller' | 'none';
}

/** The highest commission a plan may set (`MAX_RATE_BPS` of commission-payouts). */
export const COMMISSION_MAX_BPS = 3_000;

const count = { type: 'integer', unit: 'count', min: 0 } as const;

export const BENEFITS = [
  {
    key: 'assistant.seller',
    label: 'Seller assistant',
    audiences: ['seller'],
    ownerModule: 'assistant',
    state: 'available',
    payer: 'platform',
    fields: [
      { name: 'enabled', label: 'On', type: 'boolean' },
      {
        ...count,
        name: 'messagesPerMonth',
        label: 'Messages a month',
        max: ASSISTANT_LIMITS.messagesPerMonth,
      },
      {
        ...count,
        name: 'filesPerMonth',
        label: 'Files a month',
        max: ASSISTANT_LIMITS.filesPerMonth,
      },
      { ...count, name: 'rowsPerFile', label: 'Rows in a file', max: ASSISTANT_LIMITS.rowsPerFile },
      { name: 'features', label: 'Features', type: 'choices', options: ASSISTANT_FEATURES, min: 0 },
      {
        name: 'dailySpendCapMicroUsd',
        label: 'AI spend a day',
        type: 'integer',
        unit: 'micro-usd',
        min: 0,
        max: ASSISTANT_LIMITS.dailySpendCapMicroUsd,
      },
    ],
  },
  {
    key: 'catalog.photo-studio',
    label: 'Background removal',
    audiences: ['seller'],
    ownerModule: 'catalog',
    state: 'available',
    payer: 'platform',
    fields: [
      { name: 'cutoutMode', label: 'How it runs', type: 'choice', options: CUTOUT_MODES },
      {
        ...count,
        name: 'cutoutsPerMonth',
        label: 'Photos a month',
        max: PHOTO_STUDIO_LIMITS.cutoutsPerMonth,
      },
      {
        name: 'whenLimitReached',
        label: 'After the limit',
        type: 'choice',
        options: WHEN_LIMIT_REACHED,
      },
    ],
  },
  {
    key: 'commission.rate',
    label: 'Commission rate',
    audiences: ['seller'],
    ownerModule: 'commission-payouts',
    state: 'planned',
    payer: 'platform',
    fields: [
      {
        name: 'rateBps',
        label: 'Rate',
        type: 'integer',
        unit: 'bps',
        min: 0,
        max: COMMISSION_MAX_BPS,
      },
    ],
  },
  {
    key: 'store.limits',
    label: 'Store size',
    audiences: ['seller'],
    ownerModule: 'sellers',
    state: 'planned',
    payer: 'none',
    fields: [
      {
        name: 'products',
        label: 'Products',
        type: 'integer',
        unit: 'count',
        min: 1,
        max: 1_000_000,
        optional: true,
      },
      {
        name: 'teamMembers',
        label: 'Team members',
        type: 'integer',
        unit: 'count',
        min: 1,
        max: 1_000,
        optional: true,
      },
      {
        name: 'locations',
        label: 'Shipping locations',
        type: 'integer',
        unit: 'count',
        min: 1,
        max: 1_000,
        optional: true,
      },
    ],
  },
  {
    key: 'delivery.free',
    label: 'Free delivery',
    audiences: ['buyer'],
    ownerModule: 'promotions',
    state: 'planned',
    payer: 'platform',
    fields: [
      {
        name: 'minimum',
        label: 'From each seller over',
        type: 'money',
        minMinor: 0,
        maxMinor: MONEY_MAX_MINOR,
      },
      {
        name: 'perMonth',
        label: 'Most in a month',
        type: 'integer',
        unit: 'count',
        min: 1,
        max: 1_000,
        optional: true,
      },
    ],
  },
  {
    key: 'delivery.discount',
    label: 'Delivery discount',
    audiences: ['buyer'],
    ownerModule: 'promotions',
    state: 'planned',
    payer: 'platform',
    fields: [
      { name: 'rateBps', label: 'Discount', type: 'integer', unit: 'bps', min: 1, max: 10_000 },
      { name: 'when', label: 'When', type: 'choice', options: ['below-free-delivery', 'always'] },
    ],
  },
  {
    key: 'wallet.member-day',
    label: 'Member day credit',
    audiences: ['buyer'],
    ownerModule: 'promotions',
    state: 'planned',
    payer: 'platform',
    fields: [
      { name: 'rateBps', label: 'Credit', type: 'integer', unit: 'bps', min: 1, max: 10_000 },
      {
        name: 'weekdays',
        label: 'Days',
        type: 'choices',
        options: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        min: 1,
      },
      {
        name: 'perOrder',
        label: 'Most for an order',
        type: 'money',
        minMinor: 1,
        maxMinor: MONEY_MAX_MINOR,
      },
    ],
  },
  {
    key: 'promotions.coupon-pack',
    label: 'Coupons',
    audiences: ['buyer'],
    ownerModule: 'promotions',
    state: 'planned',
    payer: 'platform',
    fields: [
      { name: 'count', label: 'Coupons', type: 'integer', unit: 'count', min: 1, max: 60 },
      {
        name: 'everyMonths',
        label: 'One every',
        type: 'integer',
        unit: 'months',
        min: 1,
        max: 12,
      },
      {
        name: 'amount',
        label: 'Value',
        type: 'money',
        minMinor: 1,
        maxMinor: MONEY_MAX_MINOR,
      },
      {
        name: 'minOrder',
        label: 'Order from',
        type: 'money',
        minMinor: 0,
        maxMinor: MONEY_MAX_MINOR,
      },
      { name: 'validDays', label: 'Valid for', type: 'integer', unit: 'days', min: 1, max: 366 },
    ],
  },
] as const satisfies readonly BenefitPiece[];

export type BenefitKey = (typeof BENEFITS)[number]['key'];

export const benefitPiece = (key: unknown): BenefitPiece | null =>
  BENEFITS.find((piece) => piece.key === key) ?? null;

/** Parses a benefit's value: the entitlement keys by their own parser, the rest by their fields. */
export function parseBenefitValue(
  piece: BenefitPiece,
  raw: unknown,
  path: string,
  context: PieceContext,
): ParsedPiece {
  if (isEntitlementKey(piece.key)) {
    const parsed = parseEntitlementValue(piece.key, raw, path);
    return parsed.ok ? { ok: true, value: { ...parsed.value } } : parsed;
  }
  return parsePieceValue(piece, raw, path, context);
}
