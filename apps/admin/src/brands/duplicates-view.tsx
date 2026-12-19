'use client';

import { LinkButton, LoadError, PageHeader, SkeletonRows } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { MergeQueue } from './merge-queue.tsx';
import { API_QUEUE, BRANDS_PATH, type QueueBody, type QueueGroup } from './types.ts';

type Load = 'loading' | 'ready' | 'failed';

/**
 * The possible duplicate brands on a page of their own (brands v2): groups of brands whose names look
 * like one brand, each merged into one live brand after a confirmation or kept apart. The header has a
 * link back to the Brands list. A reader sees the groups and no buttons.
 */
export function DuplicatesView({
  title,
  canEdit,
  csrfToken,
}: {
  readonly title: string;
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('brands');
  const tl = useTranslations('load');
  const [groups, setGroups] = useState<readonly QueueGroup[]>([]);
  const [load, setLoad] = useState<Load>('loading');

  const fetchQueue = useCallback(async () => {
    setLoad('loading');
    const result = await callApi<QueueBody>('GET', API_QUEUE);
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad('failed');
      return;
    }
    setGroups(result.body.groups);
    setLoad('ready');
  }, []);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        actions={
          <LinkButton variant="secondary" href={BRANDS_PATH}>
            {t('back-to-brands')}
          </LinkButton>
        }
      />
      {load === 'loading' ? (
        <SkeletonRows label={t('loading')} rows={3} />
      ) : load === 'failed' ? (
        <LoadError
          className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
          message={t('queue.error')}
          retryLabel={tl('retry')}
          onRetry={() => void fetchQueue()}
        />
      ) : (
        <MergeQueue
          groups={groups}
          canEdit={canEdit}
          csrfToken={csrfToken}
          onSettled={() => void fetchQueue()}
        />
      )}
    </div>
  );
}
