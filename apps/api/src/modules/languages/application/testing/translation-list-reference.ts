import { hasClaimWord } from '@mondapac/shared-kernel';
import type { TranslationRowQuery } from '../ports/translation.repository';
import {
  TRANSLATION_VIEWS,
  type TranslationGroup,
  type TranslationKeyRow,
  type TranslationSelector,
  type TranslationSort,
  type TranslationView,
  type TranslationViewCounts,
} from '../../domain/translation-list';

// The rules of the Translations list in plain TypeScript: how keys group, what each view and filter
// keeps, and the order. The in-memory store answers with them, and the database test compares the
// listed SQL statements with them on the same rows, so a change to one side alone fails.

/** A group with the two facts only the filters use. */
export interface ReferenceGroup extends TranslationGroup {
  /** The English holds a claim word: the row needs a second person. */
  readonly claimWord: boolean;
  /** The English holds a placeholder, a plural or a select, or a rich tag. */
  readonly hasPlaceholders: boolean;
}

const PLACEHOLDER = /[{<]/;

/** Groups the keys; the order of the answer is the order of the first key of each group. */
export function groupTranslationKeys(rows: readonly TranslationKeyRow[]): ReferenceGroup[] {
  const ordered = rows.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byIdentity = new Map<string, TranslationKeyRow[]>();
  for (const row of ordered) {
    const identity = JSON.stringify([
      row.kind,
      row.english,
      row.status,
      row.text,
      row.sensitive,
      row.mine,
      row.approvableByYou,
      row.aiDraft,
      row.aiWords,
      row.needsHumanReview,
    ]);
    const bucket = byIdentity.get(identity);
    if (bucket === undefined) byIdentity.set(identity, [row]);
    else bucket.push(row);
  }
  const groups: ReferenceGroup[] = [];
  for (const bucket of byIdentity.values()) {
    const first = bucket[0] as TranslationKeyRow;
    const stamps = bucket.flatMap((row) => (row.updatedAtMs === null ? [] : [row.updatedAtMs]));
    groups.push({
      id: first.key,
      keys: bucket.map((row) => ({ key: row.key, version: row.version })),
      kind: first.kind,
      areas: [...new Set(bucket.map((row) => row.area))],
      english: first.english,
      status: first.status,
      text: first.text,
      sensitive: first.sensitive,
      uses: bucket.length,
      updatedAtMs: stamps.length === 0 ? null : Math.max(...stamps),
      mine: first.mine,
      approvableByYou: first.approvableByYou,
      aiDraft: first.aiDraft,
      aiWords: first.aiWords,
      needsHumanReview: first.needsHumanReview,
      claimWord: hasClaimWord(first.english),
      hasPlaceholders: PLACEHOLDER.test(first.english),
    });
  }
  return groups.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Whether a row belongs to a built-in view. */
export function inView(group: TranslationGroup, view: TranslationView): boolean {
  switch (view) {
    case 'to-translate':
      return group.status === 'missing' || (group.status === 'draft' && group.aiDraft === null);
    case 'needs-approval':
      return group.status === 'needs-approval' || group.aiDraft !== null;
    case 'english-changed':
      return group.status === 'changed';
    case 'my-edits':
      return group.mine;
    case 'human-review':
      return group.needsHumanReview && group.status !== 'obsolete';
    case 'all':
      return true;
  }
}

/** Every filter of the selector except the view (the tab counts follow these). */
export function matchesFilters(group: ReferenceGroup, selector: TranslationSelector): boolean {
  if (selector.area !== null && !group.areas.includes(selector.area)) return false;
  if (selector.kind !== null && group.kind !== selector.kind) return false;
  if (selector.status !== null && group.status !== selector.status) return false;
  if (selector.claim && !group.claimWord) return false;
  if (selector.placeholders && !group.hasPlaceholders) return false;
  if (selector.doubt && !group.aiDraft?.doubts.length) return false;
  if (selector.unedited && !group.aiWords) return false;
  if (selector.q !== null) {
    const needle = selector.q.toLowerCase();
    const hay = `${group.keys.map((k) => k.key).join('\n')}\n${group.english}\n${group.text ?? ''}`;
    if (!hay.toLowerCase().includes(needle)) return false;
  }
  return true;
}

export function sortTranslationGroups(
  groups: readonly ReferenceGroup[],
  sort: TranslationSort,
  direction: 'asc' | 'desc',
): ReferenceGroup[] {
  const sign = direction === 'asc' ? 1 : -1;
  const byId = (a: TranslationGroup, b: TranslationGroup) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return groups.slice().sort((a, b) => {
    let order = 0;
    switch (sort) {
      case 'area':
        order = byId(a, b);
        break;
      case 'uses':
        order = a.uses - b.uses;
        break;
      case 'updated':
        order = (a.updatedAtMs ?? 0) - (b.updatedAtMs ?? 0);
        break;
      case 'english':
        order = a.english.localeCompare(b.english, 'en');
        break;
    }
    return order !== 0 ? sign * order : byId(a, b);
  });
}

export function countsOf(groups: readonly TranslationGroup[]): TranslationViewCounts {
  return Object.fromEntries(
    TRANSLATION_VIEWS.map((view) => [view, groups.filter((group) => inView(group, view)).length]),
  ) as Record<TranslationView, number>;
}

/** Whether one key passes the filters of the per-key list. */
export function matchesRow(
  row: TranslationKeyRow,
  query: Pick<TranslationRowQuery, 'statuses' | 'aiDrafts' | 'area' | 'mine' | 'search'>,
): boolean {
  const asked = query.aiDrafts === true && row.aiDraft !== null;
  if (query.statuses !== null && !asked && !query.statuses.includes(row.status)) return false;
  if (query.area !== null && row.area !== query.area) return false;
  if (query.mine && !row.mine) return false;
  if (query.search === null) return true;
  const hay = `${row.key}\n${row.english}\n${row.text ?? ''}`.toLowerCase();
  return hay.includes(query.search.toLowerCase());
}
