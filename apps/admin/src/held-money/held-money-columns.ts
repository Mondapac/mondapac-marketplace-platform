// The columns of the Held money list. Seller, Why, Amount, Since and What to do are always shown;
// these can be shown, hidden and moved. The ids are the ones the export reads. The choice is the
// admin's own and lives in this browser's storage.

import { cleanColumnIds } from '../sales/columns.ts';

export const OPTIONAL_COLUMNS = ['order', 'scope', 'placed-by', 'seller-id'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const DEFAULT_COLUMNS: readonly OptionalColumn[] = ['order'];

export const FIXED_COLUMNS = ['seller', 'why', 'amount', 'since', 'next'] as const;

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);
