// The columns of the Money checks list. What, Status, Check, Amount and Found are always shown;
// these are the ones an admin can show, hide and reorder. The ids are the ones the export reads,
// so the file holds the columns on screen. The choice is the admin's own and lives in this
// browser's storage.

import { cleanColumnIds } from '../../sales/columns.ts';

export const OPTIONAL_COLUMNS = ['seller', 'stripe-object', 'last-found', 'close-reason'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const DEFAULT_COLUMNS: readonly OptionalColumn[] = ['seller'];

/** The columns always shown, in their order (what differs is the card's title). */
export const FIXED_COLUMNS = ['what', 'status', 'check', 'amount', 'found'] as const;

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);
