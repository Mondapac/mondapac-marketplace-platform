'use client';

import { toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { callApi } from '../api/client.ts';
import { brandProblemOf } from './brand-errors.ts';
import { API_BRANDS, brandPath, type UndoAnswer } from './types.ts';

export const undoPath = (mergeId: string): string => `${API_BRANDS}/merges/${mergeId}/undo`;

/** What one undone merge says: the products back, those that stay, and a brand still archived. */
export function useUndoneText() {
  const t = useTranslations('brands.undo');
  return useCallback(
    (answer: UndoAnswer): string =>
      [
        // Archived before the merge, it is archived again: its products go back to no brand.
        answer.brandBack && answer.source.status === 'archived'
          ? t('done-archived', { name: answer.source.name })
          : t('done', { name: answer.source.name, back: answer.productsBack }),
        ...(answer.productsKept > 0
          ? [t('done-kept', { kept: answer.productsKept, target: answer.target.name })]
          : []),
        ...(answer.brandBack ? [] : [t('done-other-market', { name: answer.source.name })]),
      ].join(' '),
    [t],
  );
}

/**
 * The toast after a merge, with one Undo for every merge it made (brands upgrade 2.5). Undo takes
 * them back one by one, the last first, and says how it went in one toast of its own; a merge that
 * cannot be undone stays and its reason is told. `onChanged` reads the screen again.
 */
export function useMergeToast(csrfToken: string, onChanged: () => void) {
  const t = useTranslations('brands.undo');
  const tr = useTranslations();
  const undoneText = useUndoneText();

  const undo = useCallback(
    async (mergeIds: readonly string[], toastId: string) => {
      toast.info(t('running', { count: mergeIds.length }), { id: toastId, duration: Infinity });
      const answers: UndoAnswer[] = [];
      let failed: ReturnType<typeof brandProblemOf> | null = null;
      for (const mergeId of [...mergeIds].reverse()) {
        const result = await callApi<UndoAnswer>('POST', undoPath(mergeId), {}, csrfToken);
        if (result.ok) {
          answers.push(result.body);
          continue;
        }
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        failed ??= brandProblemOf(result.failure);
      }
      if (answers.length > 0) onChanged();
      if (failed !== null) {
        const later = failed.laterBrandId;
        toast.error(tr(failed.key), {
          id: toastId,
          ...(mergeIds.length > 1
            ? { title: t('some-failed', { done: answers.length, count: mergeIds.length }) }
            : {}),
          ...(later === null
            ? {}
            : {
                action: {
                  label: t('open-later'),
                  onClick: () => window.location.assign(brandPath(later)),
                },
              }),
        });
        return;
      }
      const [only] = answers;
      if (only === undefined) return;
      toast.success(
        answers.length === 1
          ? undoneText(only)
          : t('done-many', {
              count: answers.length,
              back: answers.reduce((sum, answer) => sum + answer.productsBack, 0),
            }),
        { id: toastId },
      );
    },
    [csrfToken, onChanged, t, tr, undoneText],
  );

  return useCallback(
    (merged: {
      readonly mergeIds: readonly string[];
      readonly count: number;
      readonly productsMoved: number;
      readonly targetName: string;
    }) => {
      const text = t('merged', {
        count: merged.count,
        name: merged.targetName,
        moved: merged.productsMoved,
      });
      if (merged.mergeIds.length === 0) {
        toast.success(text);
        return;
      }
      const id = `brand-merge-${merged.mergeIds[0]}`;
      toast.success(text, {
        id,
        action: { label: t('action'), onClick: () => void undo(merged.mergeIds, `${id}-undo`) },
      });
    },
    [t, undo],
  );
}
