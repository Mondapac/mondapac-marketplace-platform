'use client';

import { DetailSkeleton, LoadError, Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { CategoriesTab } from '../categories/categories-tab.tsx';
import type { BlogCategory, TaxonomyRead } from '../categories/category-model.ts';
import { API_BLOG_TAXONOMY, BLOG_PATH, TAXONOMY_PATH } from '../types.ts';
import { TagsSection } from './tags-section.tsx';

type Load = 'loading' | 'ready' | 'failed';
export type TaxonomyTab = 'categories' | 'tags';

/**
 * Blog › Categories and Blog › Tags: one page with a tab row (Posts, Categories, Tags) over the
 * Market's blog taxonomy, read once and shared by both tabs.
 */
export function TaxonomyView({
  canEdit,
  canUpload = false,
  csrfToken,
  tab = 'categories',
}: {
  readonly canEdit: boolean;
  /** `blog.media.edit`: upload a category cover from the library dialog. */
  readonly canUpload?: boolean;
  readonly csrfToken: string;
  readonly tab?: TaxonomyTab;
}) {
  const t = useTranslations('blog.taxonomy');
  const tr = useTranslations('route');
  const [load, setLoad] = useState<Load>('loading');
  const [data, setData] = useState<TaxonomyRead | null>(null);

  const fetchAll = useCallback(async () => {
    const result = await callApi<TaxonomyRead>('GET', API_BLOG_TAXONOMY);
    if (result.ok) {
      setData(result.body);
      setLoad('ready');
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      setLoad('failed');
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const tabs = (
    <Tabs
      label={t('tabs')}
      activeId={tab}
      items={[
        { id: 'posts', label: t('tab-posts'), href: BLOG_PATH },
        { id: 'categories', label: t('categories'), href: TAXONOMY_PATH },
        { id: 'tags', label: t('tags'), href: `${TAXONOMY_PATH}?tab=tags` },
      ]}
    />
  );

  if (load === 'loading') {
    return (
      <div className="flex flex-col gap-4">
        {tabs}
        <DetailSkeleton label={t('loading')} slowLabel={tr('slow')} rows={4} />
      </div>
    );
  }
  if (load === 'failed' || data === null) {
    return (
      <div className="flex flex-col gap-4">
        {tabs}
        <LoadError
          className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
          message={t('load-error')}
          retryLabel={t('retry')}
          onRetry={() => {
            setLoad('loading');
            void fetchAll();
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {tabs}
      {tab === 'tags' ? (
        <TagsSection tags={data.tags} canEdit={canEdit} csrfToken={csrfToken} reload={fetchAll} />
      ) : (
        <CategoriesTab
          data={data}
          locales={data.locales ?? null}
          canEdit={canEdit}
          canUpload={canUpload}
          csrfToken={csrfToken}
          onData={(categories: readonly BlogCategory[]) =>
            setData((current) => (current === null ? current : { ...current, categories }))
          }
          reload={fetchAll}
        />
      )}
    </div>
  );
}
