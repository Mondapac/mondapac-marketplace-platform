'use client';

import {
  Badge,
  Button,
  DetailSkeleton,
  EmptyState,
  LoadError,
  PageRowActions,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { AddFeatureSetDialog } from './add-feature-set-dialog.tsx';
import { API_FEATURE_SETS, featureSetPath, textIn, type FeatureSetList } from './types.ts';

type Load<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: T }
  | { readonly state: 'missing' }
  | { readonly state: 'failed' };

const ROW =
  'grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus';

/**
 * The Feature sets list, full width: every feature set (attribute family) of the Market with its
 * name, code and counts. The search reads both. A row opens the set's own page; an admin who can
 * edit adds a set from the title row.
 */
export function FeatureSetsTab({
  legacyId = null,
  canEdit,
  csrfToken,
}: {
  /** An old `?id=` link: once the list is read, the page moves to that set's own page. */
  readonly legacyId?: string | null;
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('attributes.feature-sets');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<Load<FeatureSetList>>({ state: 'loading' });
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);

  const fetchSets = useCallback(async () => {
    setLoad({ state: 'loading' });
    const result = await callApi<FeatureSetList>('GET', API_FEATURE_SETS);
    if (result.ok) {
      setLoad({ state: 'ready', value: result.body });
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setLoad({ state: 'failed' });
  }, []);

  useEffect(() => {
    void fetchSets();
  }, [fetchSets]);

  useEffect(() => {
    if (legacyId === null || load.state !== 'ready') return;
    const row = load.value.items.find((item) => item.id === legacyId);
    if (row !== undefined) window.location.replace(featureSetPath(row.code));
  }, [legacyId, load]);

  const nameOf = (row: FeatureSetList['items'][number]) => textIn(row.names, pageLocale, row.code);
  const needle = search.trim().toLowerCase();
  const rows =
    load.state === 'ready'
      ? load.value.items
          .map((row) => ({ ...row, name: nameOf(row) }))
          .filter(
            (row) =>
              needle === '' ||
              [row.code, ...Object.values(row.names ?? {})].some((text) =>
                text.toLowerCase().includes(needle),
              ),
          )
      : [];

  return (
    <div>
      {canEdit && load.state === 'ready' ? (
        <PageRowActions>
          <Button onClick={() => setAdding(true)}>{t('add.open')}</Button>
        </PageRowActions>
      ) : null}
      {adding && load.state === 'ready' ? (
        <AddFeatureSetDialog
          locales={load.value.locales}
          sources={load.value.items
            .filter((row) => row.status === 'active')
            .map((row) => ({ id: row.id, code: row.code, name: nameOf(row) }))}
          reviewed={load.value.review?.reviewed === true}
          csrfToken={csrfToken}
          onClose={() => setAdding(false)}
          onCreated={(code) => {
            // The set's own page, where its groups are edited, says it was added.
            toast.flash('success', t('added'));
            window.location.assign(featureSetPath(code));
          }}
        />
      ) : null}
      <section
        aria-label={t('list-label')}
        className="flex min-w-0 flex-col rounded-lg border border-line bg-surface"
      >
        <div role="search" aria-label={t('filters')} className="border-b border-line p-4">
          <TextField
            name="feature-set-search"
            type="search"
            label={t('search')}
            value={search}
            autoComplete="off"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {load.state === 'loading' ? (
          <div className="p-4">
            <DetailSkeleton
              label={t('loading')}
              slowLabel={tl('slow')}
              rows={4}
              title={false}
              framed={false}
            />
          </div>
        ) : null}
        {load.state === 'failed' ? (
          <LoadError
            className="flex flex-col items-start gap-3 p-6"
            message={t('load-error')}
            retryLabel={tl('retry')}
            onRetry={() => void fetchSets()}
          />
        ) : null}
        {load.state === 'ready' && rows.length === 0 ? (
          <EmptyState
            size="compact"
            icon="columns"
            title={load.value.items.length === 0 ? t('empty') : t('empty-filtered')}
            action={
              load.value.items.length === 0 ? undefined : (
                <Button variant="secondary" onClick={() => setSearch('')}>
                  {t('clear-search')}
                </Button>
              )
            }
          />
        ) : null}
        {rows.length > 0 ? (
          <ul className="divide-y divide-line" aria-label={t('list-label')}>
            {rows.map((row) => (
              <li key={row.id}>
                <a href={featureSetPath(row.code)} className={ROW}>
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold wrap-anywhere text-fg">
                      <bdi>{row.name}</bdi>
                    </span>
                    {row.status !== 'active' ? (
                      <Badge tone="neutral">{t(`status.${row.status}`)}</Badge>
                    ) : null}
                  </span>
                  <span className="text-sm whitespace-nowrap text-fg-muted">
                    {t('products', { count: row.productCount })}
                  </span>
                  <span className="col-span-2 text-sm wrap-anywhere text-fg-muted">
                    {row.name === row.code ? null : (
                      <>
                        <bdi>{row.code}</bdi> ·{' '}
                      </>
                    )}
                    {t('counts', { groups: row.groupCount, attributes: row.attributeCount })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        {load.state === 'ready' && load.value.truncated ? (
          <p className="border-t border-line px-4 py-3 text-sm text-fg-muted">{t('truncated')}</p>
        ) : null}
      </section>
    </div>
  );
}
