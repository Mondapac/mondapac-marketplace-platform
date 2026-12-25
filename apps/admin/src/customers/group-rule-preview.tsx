'use client';

import { Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { ruleKey, type GroupRule } from './group-rule.ts';
import type { GroupLiveUse } from './groups-types.ts';

/** How long after the last change the count is asked for. */
const WAIT_MS = 400;

interface PreviewAnswer {
  readonly count: number;
  readonly liveSegmentUse?: GroupLiveUse;
}

export type RulePreview =
  | { readonly state: 'incomplete' | 'loading' }
  /** The button that asks again stays while it does, so focus is not lost. */
  | { readonly state: 'failed'; readonly retrying: boolean }
  | {
      readonly state: 'ready';
      readonly count: number;
      readonly liveUse: GroupLiveUse | null;
    };

/**
 * How many customers meet the conditions now (`POST customers/admin/groups/preview`), asked again
 * shortly after each change. An answer to older conditions is dropped, never shown.
 */
export function useRulePreview(
  /** Null while the conditions are not complete. */
  rule: GroupRule | null,
  groupId: string | null,
  csrfToken: string,
): { readonly preview: RulePreview; readonly retry: () => void } {
  const [answer, setAnswer] = useState<{ readonly key: string; readonly preview: RulePreview }>();
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const key = rule === null ? null : ruleKey(rule);
  const latest = useRef(rule);
  latest.current = rule;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void callApi<PreviewAnswer>(
        'POST',
        'customers/admin/groups/preview',
        { rule: latest.current, ...(groupId === null ? {} : { groupId }) },
        csrfToken,
      ).then((result) => {
        if (!live) return;
        if (!result.ok && result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setRetrying(false);
        setAnswer({
          key,
          preview: result.ok
            ? {
                state: 'ready',
                count: result.body.count,
                liveUse: result.body.liveSegmentUse ?? null,
              }
            : { state: 'failed', retrying: false },
        });
      });
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, groupId, csrfToken, attempt]);

  return {
    preview:
      key === null
        ? { state: 'incomplete' }
        : answer?.key === key
          ? answer.preview.state === 'failed'
            ? { state: 'failed', retrying }
            : answer.preview
          : { state: 'loading' },
    retry: () => {
      setRetrying(true);
      setAttempt((count) => count + 1);
    },
  };
}

/**
 * The count before saving, and a warning when a live promotion already uses the group: short lines
 * for the footer of the dialog, always in view beside the button that saves.
 */
export function RulePreviewNote({
  id,
  preview,
  changed,
  onRetry,
}: {
  /** What the save button is described by. */
  readonly id: string;
  readonly preview: RulePreview;
  /** The conditions differ from the saved ones, so saving changes who a promotion reaches. */
  readonly changed: boolean;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('customers.groups.rule.preview');
  const liveUse = preview.state === 'ready' && changed ? preview.liveUse : null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 sm:justify-end">
        <p
          id={id}
          role="status"
          className={preview.state === 'ready' ? 'font-medium text-fg' : undefined}
        >
          {preview.state === 'ready'
            ? t('count', { count: preview.count })
            : t(preview.state === 'failed' ? 'failed' : preview.state)}
        </p>
        {preview.state === 'failed' ? (
          <Button variant="link" loading={preview.retrying} onClick={onRetry}>
            {t('retry')}
          </Button>
        ) : null}
      </div>
      {liveUse === 'some' || liveUse === 'unknown' ? (
        <p role="status" className="text-attention-fg">
          {t(`live-${liveUse}`)}
        </p>
      ) : null}
    </div>
  );
}
