// Answers of the Tax settings page (apps/api settings tax-settings.dto.ts) and of the two readiness
// counts beside it. Reading needs the protected `settings.tax.view`, every change `settings.tax.manage`;
// approving a proposal also needs a two-step code given for the proposal's `subject`.

import {
  ANSWERS_HREF,
  ANSWERS_PATH,
  ANSWERS_VIEW_PERMISSION,
  isLegal,
  isOpen,
  type AdviserAnswers,
} from './answers-types.ts';
import { OWN_PATH, OWN_SECTION_ID, OWN_VIEW_PERMISSION } from './own-registration-types.ts';

export const TAX_SETTINGS_VIEW_PERMISSION = 'settings.tax.view';
export const TAX_SETTINGS_MANAGE_PERMISSION = 'settings.tax.manage';
export const TAX_SETTINGS_HREF = '/settings/tax';
export const TAX_SETTINGS_PATH = 'settings/admin/tax';
export const TAX_PROPOSALS_PATH = `${TAX_SETTINGS_PATH}/proposals`;
export const TAX_CONTROL_ACTION = 'settings.tax-control.change';

export const PERIOD_CODE = 'tax-report-period';
export const DAYS_CODE = 'tax-difference-days';
export const SECOND_ADMIN_CODE = 'tax-second-admin';
export type TaxControlCode = typeof DAYS_CODE | typeof SECOND_ADMIN_CODE;

/** What the API accepts. */
export const MAX_DAYS = 30;
export const PROPOSAL_REASON_MAX = 500;
/** How many admins must count before a second admin can be required. */
export const SECOND_ADMINS_NEEDED = 2;

export interface TaxSetting {
  readonly code: string;
  readonly value: string;
  readonly version: number;
  readonly updatedAt: string | null;
  readonly review: { readonly reviewed: boolean };
}

export interface TaxProposal {
  readonly id: string;
  readonly code: TaxControlCode;
  readonly value: string;
  readonly reason: string;
  readonly proposedAt: string;
  readonly proposedBy: string | null;
  /** The setting changed since: it can only be withdrawn. */
  readonly stale: boolean;
  /** The code of what stops this admin from approving it. */
  readonly blockedBy: string | null;
  readonly subject: string;
}

export interface TaxSettings {
  readonly settings: readonly TaxSetting[];
  readonly currency: string;
  readonly yearStartMonth: number | null;
  readonly proposals: readonly TaxProposal[];
  /** How many admins count as one of two; null when it could not be read. */
  readonly secondAdmins: number | null;
}

/** One count of the readiness list; null when it could not be read. */
export type Counted =
  | {
      readonly open: number;
      readonly total: number;
      /** The Market has the rule off, so `open` is what it would do. Never shown as done. */
      readonly off?: true;
    }
  | null
  | 'no-access';

export interface ReadinessCheck {
  readonly id: 'registration' | 'categories' | 'products' | 'sellers' | 'buying' | 'answers';
  readonly path: string;
  readonly href: string;
  readonly permission: string;
  readonly countOf: (body: unknown) => Counted;
}

const numberIn = (body: unknown, key: string): number => {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === 'number' ? value : Number.NaN;
};
const counted = (open: number, total: number): Counted =>
  Number.isNaN(open) || Number.isNaN(total) ? null : { open, total };

export const SELLER_READINESS_PATH = 'sellers/admin/tax/readiness';

/** The approved sellers the buying gate closes for each answer to what an overdue difference does. */
export function closedWhenOf(body: unknown, difference: 'warn' | 'close'): Counted {
  const closedWhen = (body as { readonly closedWhen?: unknown } | null)?.closedWhen;
  return counted(numberIn(closedWhen, difference), numberIn(body, 'approved'));
}

/** The checks whose part of the tax section is built. A later part adds its own row. */
export const READINESS_CHECKS: readonly ReadinessCheck[] = [
  {
    // Not a count: open until a status is recorded.
    id: 'registration',
    path: OWN_PATH,
    href: `#${OWN_SECTION_ID}`,
    permission: OWN_VIEW_PERMISSION,
    countOf: (body) => {
      const status = (body as { readonly status?: unknown } | null)?.status;
      return typeof status === 'string' ? { open: status === 'unknown' ? 1 : 0, total: 1 } : null;
    },
  },
  {
    id: 'categories',
    path: 'catalog/admin/category-tax/readiness',
    href: '/catalog/categories',
    permission: 'catalog.category-tree.view',
    countOf: (body) => counted(numberIn(body, 'withoutRule'), numberIn(body, 'categories')),
  },
  {
    id: 'products',
    path: 'catalog/admin/product-tax-differences/readiness',
    href: '/catalog/products?tax=differs',
    permission: 'catalog.product.view',
    countOf: (body) => {
      const open = numberIn(body, 'productsToCheck');
      return counted(open, open);
    },
  },
  {
    id: 'sellers',
    path: SELLER_READINESS_PATH,
    href: '/sellers',
    permission: 'sellers.tax-registration.view',
    countOf: (body) =>
      counted(numberIn(body, 'differs') + numberIn(body, 'notChecked'), numberIn(body, 'approved')),
  },
  {
    id: 'buying',
    path: SELLER_READINESS_PATH,
    href: '/sellers',
    permission: 'sellers.tax-registration.view',
    countOf: (body) => {
      const enforced = (body as { readonly enforced?: unknown } | null)?.enforced;
      if (typeof enforced !== 'boolean') return null;
      const count = counted(numberIn(body, 'closed'), numberIn(body, 'approved'));
      return enforced || count === null || count === 'no-access' ? count : { ...count, off: true };
    },
  },
  {
    id: 'answers',
    path: ANSWERS_PATH,
    href: ANSWERS_HREF,
    permission: ANSWERS_VIEW_PERMISSION,
    countOf: (body) => {
      const topics = (body as Partial<AdviserAnswers> | null)?.topics;
      if (!Array.isArray(topics)) return null;
      // The lawyer's topics open features of the site; sales do not wait for them.
      const tax = (topics as AdviserAnswers['topics']).filter(({ topic }) => !isLegal(topic));
      return counted(tax.filter(({ state }) => !isOpen(state)).length, tax.length);
    },
  },
];
/** Read and done: nothing is open, and the rule behind it is on. */
export const isDone = (count: Counted): boolean =>
  typeof count === 'object' && count !== null && count.open === 0 && count.off !== true;
export type Readiness = Readonly<Record<ReadinessCheck['id'], Counted>>;
