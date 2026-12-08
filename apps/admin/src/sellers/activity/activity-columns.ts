// The columns of the seller Activity list. When, Who, Action and Fields changed are always shown;
// these are the ones an admin can show, hide and reorder. The ids are the ones the export endpoint
// reads. The choice is the admin's own and lives in this browser's storage.

import { cleanColumnIds } from '../../sales/columns.ts';

export const FIXED_COLUMNS = ['when', 'who', 'action', 'fields'] as const;
export const OPTIONAL_COLUMNS = ['area', 'acting-as', 'row-id'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export const DEFAULT_COLUMNS: readonly OptionalColumn[] = ['area'];

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);
