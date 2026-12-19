'use client';

import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import type {
  ChangesListContext,
  RevisionHistorySource,
} from '../shared/revision-history/changes-list.tsx';
import {
  RevisionHistory,
  type RevisionFocus,
  type RevisionHistoryView,
} from '../shared/revision-history/revision-history.tsx';
import { API_CATEGORIES, CATEGORIES_PATH } from './types.ts';

/** Where a category's history lives and how the category pages word it. */
export function categoryHistorySource(categoryId: string): RevisionHistorySource {
  return {
    base: `${API_CATEGORIES}/${encodeURIComponent(categoryId)}`,
    ns: 'categories.revisions',
    listNs: 'categories.changes-list',
    savedKey: 'admin.catalog.category-changes',
    exportName: 'category-changes',
    // A category has no values of its own: keywords are what is added or removed.
    groups: ['settings', 'added', 'removed', 'translations'],
  };
}

/** The address of a category's page opened on its History tab, in the Changes view. */
export function categoryChangesHref(categoryId: string, focus: RevisionFocus | null): string {
  const params = new URLSearchParams({ tab: 'history', view: 'changes' });
  if (focus !== null) {
    params.set('revision', String(focus.revision));
    params.set('group', focus.group);
  }
  return `${CATEGORIES_PATH}/${encodeURIComponent(categoryId)}?${params.toString()}`;
}

/**
 * The History tab of a category (revision history design, phase 2): the shared Timeline and
 * Changes super list on the category's history routes. On the category's own page the Changes
 * view opens in place; in the narrow details pane beside the tree, it opens the category's page.
 */
export function CategoryRevisions({
  categoryId,
  list,
  initialView,
  initialFocus,
}: {
  readonly categoryId: string;
  /** What the Changes super list needs (the Market's paging, the session); none in the pane. */
  readonly list?: ChangesListContext;
  readonly initialView?: RevisionHistoryView;
  readonly initialFocus?: RevisionFocus | null;
}) {
  const router = useRouter();
  const source = useMemo(() => categoryHistorySource(categoryId), [categoryId]);
  return (
    <RevisionHistory
      source={source}
      {...(list === undefined ? {} : { list })}
      {...(initialView === undefined ? {} : { initialView })}
      {...(initialFocus === undefined ? {} : { initialFocus })}
      onOpenChanges={(focus) => router.push(categoryChangesHref(categoryId, focus))}
    />
  );
}
