import { MONEY_MAX_MINOR, type Piece, type PieceField } from './piece';

// The conditions of the plan library (membership plan v5.2 section 3): what may let a member into a
// plan or keep them there, and who a plan is for. The evaluator (`domain/evaluation`) reads
// `orders.spend` and `orders.count`; they turn `available` with the port that answers from the order
// counting (build PR 1.1). Every other one has no data yet and is `unknown` to the evaluator. A
// program with a planned piece cannot be turned on. A condition of a later phase joins this list with the PR that builds its data.

const days = (max: number): PieceField => ({
  name: 'days',
  label: 'In the last days',
  type: 'integer',
  unit: 'days',
  min: 1,
  max,
});

export const CONDITIONS = [
  {
    key: 'orders.spend',
    label: 'Spend',
    audiences: ['buyer'],
    ownerModule: 'ordering',
    state: 'planned',
    fields: [
      {
        name: 'amount',
        label: 'Amount',
        type: 'money',
        minMinor: 1,
        maxMinor: MONEY_MAX_MINOR,
      },
      days(366),
    ],
  },
  {
    key: 'orders.count',
    label: 'Number of orders',
    audiences: ['buyer'],
    ownerModule: 'ordering',
    state: 'planned',
    fields: [
      { name: 'count', label: 'Orders', type: 'integer', unit: 'count', min: 1, max: 1_000 },
      days(366),
      {
        name: 'minOrder',
        label: 'Each order from',
        type: 'money',
        minMinor: 0,
        maxMinor: MONEY_MAX_MINOR,
      },
    ],
  },
  {
    key: 'orders.sellers',
    label: 'Different stores',
    audiences: ['buyer'],
    ownerModule: 'ordering',
    state: 'planned',
    fields: [
      { name: 'count', label: 'Stores', type: 'integer', unit: 'count', min: 2, max: 100 },
      days(366),
    ],
  },
  {
    key: 'orders.refund-rate',
    label: 'Refund and cancellation rate',
    audiences: ['buyer'],
    ownerModule: 'ordering',
    state: 'planned',
    fields: [
      { name: 'maxBps', label: 'At most', type: 'integer', unit: 'bps', min: 0, max: 10_000 },
      days(366),
    ],
  },
  {
    key: 'customers.account-age',
    label: 'Account age',
    audiences: ['buyer'],
    ownerModule: 'customers',
    state: 'planned',
    fields: [
      { name: 'minDays', label: 'At least', type: 'integer', unit: 'days', min: 0, max: 3_660 },
    ],
  },
  {
    key: 'customers.group',
    label: 'Customer group',
    audiences: ['buyer'],
    ownerModule: 'customers',
    state: 'planned',
    fields: [{ name: 'groupIds', label: 'Any of', type: 'refs', of: 'customer-group', max: 20 }],
  },
  {
    key: 'area.service-area',
    label: 'Area',
    audiences: ['buyer', 'seller'],
    ownerModule: 'sellers',
    state: 'planned',
    fields: [{ name: 'codes', label: 'Any of', type: 'refs', of: 'service-area', max: 50 }],
  },
  {
    key: 'sellers.health-score',
    label: 'Health score',
    audiences: ['seller'],
    ownerModule: 'sellers',
    state: 'planned',
    fields: [
      { name: 'minScore', label: 'At least', type: 'integer', unit: 'count', min: 1, max: 100 },
      {
        name: 'months',
        label: 'Months in a row',
        type: 'integer',
        unit: 'months',
        min: 1,
        max: 24,
      },
    ],
  },
  {
    key: 'sellers.sales',
    label: 'Sales',
    audiences: ['seller'],
    ownerModule: 'ordering',
    state: 'planned',
    fields: [
      {
        name: 'amount',
        label: 'Amount',
        type: 'money',
        minMinor: 1,
        maxMinor: MONEY_MAX_MINOR,
      },
      days(366),
    ],
  },
  {
    key: 'sellers.business-activity',
    label: 'Business activity',
    audiences: ['seller'],
    ownerModule: 'sellers',
    state: 'planned',
    fields: [{ name: 'codes', label: 'Any of', type: 'refs', of: 'business-activity', max: 50 }],
  },
  {
    key: 'sellers.store-age',
    label: 'Store age',
    audiences: ['seller'],
    ownerModule: 'sellers',
    state: 'planned',
    fields: [
      {
        name: 'minDays',
        label: 'Days since approval',
        type: 'integer',
        unit: 'days',
        min: 0,
        max: 3_660,
      },
    ],
  },
] as const satisfies readonly Piece[];

export type ConditionKey = (typeof CONDITIONS)[number]['key'];

export const conditionPiece = (key: unknown): Piece | null =>
  CONDITIONS.find((piece) => piece.key === key) ?? null;
