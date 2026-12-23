'use client';

import { toast, type MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { editorProblemOf } from '../editor/editor-errors.ts';
import { API_BLOG_POSTS, postPath } from '../types.ts';
import { ROW_ACTIONS, type PostListRow, type RowAction } from './posts-list-types.ts';

const REVIEWING: readonly RowAction[] = ['approve', 'request-changes', 'reviewer-edit'];
/** Publishing, pausing and the rest are done in the publishing panel of the review page. */
const PUBLISHING: readonly RowAction[] = [
  'publish',
  'schedule',
  'unschedule',
  'pause',
  'resume',
  'archive',
  'rename-slug',
  'feature',
];

/** Refusals of Duplicate that read differently from the editor's words for the same code. */
const DUPLICATE_ERRORS: Readonly<Record<string, string>> = {
  'validation.failed': 'blog.list.actions.duplicate-error.invalid',
  'blog.wrong-state': 'blog.list.actions.duplicate-error.nothing',
  'blog.slug-taken': 'blog.list.actions.duplicate-error.slug',
};

/** The message key of a refused Duplicate. */
export function duplicateErrorKey(failure: ApiFailure): string {
  return DUPLICATE_ERRORS[failure.code] ?? editorProblemOf(failure).key;
}

/**
 * The Actions menu of a post row: what the row's `actions` array names (the API decides per
 * caller, state and owner). An id this panel does not know is ignored.
 *   - Open: the post's editor, when the row names open, edit or submit.
 *   - Review and publish: the review page, when the caller may decide on the version in review or
 *     publish, schedule, pause, put back, archive or feature the post.
 *   - Duplicate (blog upgrade 5.1): the one item that acts here. It makes a new draft, a full copy
 *     of the post in this Market, and opens it in the editor; a refusal is a toast. The source is
 *     never changed, so the list needs no refresh. One duplicate runs at a time.
 */
export function usePostRowActions(csrfToken?: string): (row: PostListRow) => readonly MenuItem[] {
  const t = useTranslations('blog.list.actions');
  const tAll = useTranslations();
  const router = useRouter();
  const working = useRef(false);

  async function duplicate(row: PostListRow) {
    if (working.current) return;
    working.current = true;
    const result = await callApi<{ readonly id: string }>(
      'POST',
      `${API_BLOG_POSTS}/${row.id}/duplicate`,
      undefined,
      csrfToken,
    );
    working.current = false;
    if (result.ok) {
      toast.success(t('duplicated'));
      router.push(postPath(result.body.id));
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      toast.error(tAll(duplicateErrorKey(result.failure)));
    }
  }

  return (row) => {
    const named = ROW_ACTIONS.filter((action) => row.actions.includes(action));
    const has = (...ids: readonly RowAction[]) => ids.some((id) => named.includes(id));
    const items: MenuItem[] = [];
    const go = (id: string, label: string, href: string) =>
      items.push({ id, label, onSelect: () => router.push(href) });
    if (has('open', 'edit', 'submit')) go('open', t('open'), postPath(row.id));
    if (has(...REVIEWING, ...PUBLISHING)) {
      go('review', t('review'), `${postPath(row.id)}/review`);
    }
    if (has('duplicate') && csrfToken !== undefined) {
      items.push({ id: 'duplicate', label: t('duplicate'), onSelect: () => void duplicate(row) });
    }
    return items;
  };
}
