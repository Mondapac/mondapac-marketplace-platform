'use client';

import { DetailSkeleton, LoadError, Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { CategoriesTab } from '../categories/categories-tab.tsx';
import type { BlogCategory, TaxonomyRead } from '../categories/category-model.ts';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { TagsTab } from '../tags/tags-tab.tsx';
import { API_BLOG_TAXONOMY, BLOG_PATH, TAXONOMY_PATH } from '../types.ts';

type Load = 'loading' | 'ready' | 'failed';
export type TaxonomyTab = 'categories' | 'tags';

/** What the Tags super list needs of the page: the Market's List paging, the admin, the zone. */
export interface TagsListContext {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}

const NO_LIST_CONTEXT: TagsListContext = {
  paging: 'prev-next',
  accountId: '',
  marketId: '',
  zone: 'UTC',
};

/**
 * Blog › Categories and Blog › Tags: one page with a tab row (Posts, Categories, Tags). The
 * Categories tab reads the Market's blog taxonomy once; the Tags tab is a super list with its own
 * paged reads (blog upgrade PR 2.2).
 */
export function TaxonomyView(props: {
  readonly canEdit: boolean;
  /** `blog.media.edit`: upload a category cover from the library dialog. */
  readonly canUpload?: boolean;
  readonly csrfToken: string;
  readonly tab?: TaxonomyTab;
  /** For the Tags tab; the shot harness and the Categories tab leave it out. */
  readonly tagsList?: TagsListContext;
}) {
  const { canEdit, csrfToken, tab = 'categories' } = props;
  const tagsList = props.tagsList ?? NO_LIST_CONTEXT;
  const t = useTranslations('blog.taxonomy');
  if (tab === 'tags') {
    return (
      <div className="flex flex-col gap-4">
        <TaxonomyTabs tab="tags" label={t('tabs')} />
        <TagsTab {...tagsList} canEdit={canEdit} csrfToken={csrfToken} />
      </div>
    );
  }
  return <CategoriesView {...props} />;
}

function TaxonomyTabs({ tab, label }: { readonly tab: TaxonomyTab; readonly label: string }) {
  const t = useTranslations('blog.taxonomy');
  return (
    <Tabs
      label={label}
      activeId={tab}
      items={[
        { id: 'posts', label: t('tab-posts'), href: BLOG_PATH },
        { id: 'categories', label: t('categories'), href: TAXONOMY_PATH },
        { id: 'tags', label: t('tags'), href: `${TAXONOMY_PATH}?tab=tags` },
      ]}
    />
  );
}

function CategoriesView({
  canEdit,
  canUpload = false,
  csrfToken,
}: {
  readonly canEdit: boolean;
  readonly canUpload?: boolean;
  readonly csrfToken: string;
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

  const tabs = <TaxonomyTabs tab="categories" label={t('tabs')} />;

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
    </div>
  );
}
