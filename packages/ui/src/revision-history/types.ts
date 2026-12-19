/**
 * The shared revision-history pattern (revision history design, phase 1): the view models the
 * Timeline cards and the Changes table draw. A page maps its own API onto them; wording (labels,
 * summary lines, time) comes from the page, so the components know no language.
 */

export const REVISION_GROUPS = ['settings', 'added', 'removed', 'changed', 'translations'] as const;
export type RevisionGroup = (typeof REVISION_GROUPS)[number];

/** One change, with readable values ("—" for empty, Yes or No, "No limit"). */
export interface RevisionChangeView {
  readonly group: RevisionGroup;
  /** What changed: "Longest text", "Value added". */
  readonly label: string;
  /** The value or item the change belongs to, or null for a setting. */
  readonly item: string | null;
  readonly locale: string | null;
  readonly before: string;
  readonly after: string;
}
