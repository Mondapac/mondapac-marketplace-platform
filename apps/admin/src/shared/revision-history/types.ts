/**
 * The answers of the revision-history routes (revision history design): the revision list and the
 * Changes super list, the same for every record that has a History tab (attributes, categories).
 */

export const REVISION_GROUP_NAMES = [
  'settings',
  'added',
  'removed',
  'changed',
  'translations',
] as const;
export type RevisionGroupName = (typeof REVISION_GROUP_NAMES)[number];

export interface RevisionAuthor {
  readonly kind: 'member' | 'platform' | 'system';
  readonly displayName: string | null;
}

export interface RevisionListItem {
  readonly no: number;
  readonly at: string;
  readonly by: RevisionAuthor;
  readonly source: 'seed' | 'admin';
  readonly bulk: boolean;
  readonly created: boolean;
  readonly summary: readonly { readonly group: RevisionGroupName; readonly count: number }[];
}

export interface RevisionListAnswer {
  readonly items: readonly RevisionListItem[];
  readonly next: number | null;
}

export interface HistoryChangeRow {
  readonly group: RevisionGroupName;
  readonly field: string;
  readonly label: string;
  readonly item: string | null;
  readonly locale: string | null;
  readonly before: string;
  readonly after: string;
}

export interface ChangeListRow extends HistoryChangeRow {
  readonly revisionNo: number;
  readonly at: string;
  readonly by: RevisionAuthor;
  readonly source: 'seed' | 'admin';
}

export interface ChangeListAnswer {
  readonly items: readonly ChangeListRow[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
}
