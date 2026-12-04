// The columns of the admin order list. The order reference and the status are always shown; these
// are the ones an admin can hide, show and reorder. The choice is the admin's own and lives in this
// browser's storage, as the product list's does.

import { cleanColumnIds } from '../sales/columns.ts';

export const OPTIONAL_COLUMNS = [
  'items',
  'placed',
  'paid',
  'payment',
  'customer',
  'sellers',
  'steps',
  'deadline',
  'total',
  'next-step',
] as const;
export type OrderColumn = (typeof OPTIONAL_COLUMNS)[number];

/**
 * The columns shown until the admin chooses others: the photos, the customer, the total (before
 * the wide columns, so a narrow screen never cuts the money off), the seller badges, the compact steps
 * and the next deadline. Placed, Paid and Payment are
 * one click away in the column picker. A wide choice scrolls sideways from 1024 px (the table's
 * own scroller); the order and its status stay in view first.
 */
export const DEFAULT_COLUMNS: readonly OrderColumn[] = [
  'items',
  'customer',
  'total',
  'sellers',
  'steps',
  'deadline',
];

/**
 * The columns a stored choice names, in its order: unknown and repeated ids are dropped. Nothing
 * stored means the defaults; a stored choice with no column left means the fixed columns alone.
 */
export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OrderColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);

/**
 * The export columns the shown list columns stand for, in the shown order. Order, Placed, Status
 * and Payment always leave; Customer has no column in the file (the export names no buyer); Total
 * brings its currency and tax, and Sellers the store names. Fulfilment is always asked for: the list
 * shows it in the status cell.
 */
export const exportColumnIds = (columns: readonly OrderColumn[]): readonly string[] => [
  ...columns.flatMap((column): readonly string[] => {
    switch (column) {
      case 'paid':
        return ['paid'];
      case 'total':
        return ['currency', 'total', 'tax'];
      case 'sellers':
        return ['sellers', 'stores'];
      default:
        return [];
    }
  }),
  'fulfilment',
];
