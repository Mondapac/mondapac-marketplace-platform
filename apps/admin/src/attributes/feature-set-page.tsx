'use client';

import {
  Badge,
  Banner,
  DetailSkeleton,
  EmptyState,
  Icon,
  LoadError,
  PageHeader,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { FeatureSetEditor } from './feature-set-editor.tsx';
import { fromDetail } from './feature-set-editor-model.ts';
import { FeatureSetRow } from './feature-set-rows.tsx';
import {
  API_FEATURE_SETS,
  FEATURE_SETS_PATH,
  textIn,
  type FeatureSetDetail,
  type FeatureSetList,
} from './types.ts';

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: FeatureSetDetail }
  | { readonly state: 'missing' }
  | { readonly state: 'failed' };

/**
 * One feature set on its own page (`/catalog/feature-sets/<code>`): the editor for an admin who
 * can edit an active set, a read-only table of the same groups for anyone else. The API reads a
 * set by id, so the code is found in the list first.
 */
export function FeatureSetPage({
  code,
  canEdit,
  csrfToken,
}: {
  readonly code: string;
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('attributes');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [saved, setSaved] = useState(0);

  const fetchSet = useCallback(async () => {
    setLoad({ state: 'loading' });
    const list = await callApi<FeatureSetList>('GET', API_FEATURE_SETS);
    if (!list.ok) {
      if (list.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad({ state: 'failed' });
      return;
    }
    const row = list.body.items.find((item) => item.code === code);
    if (row === undefined) {
      setLoad({ state: 'missing' });
      return;
    }
    const result = await callApi<FeatureSetDetail>(
      'GET',
      `${API_FEATURE_SETS}/${encodeURIComponent(row.id)}`,
    );
    if (result.ok) {
      setLoad({ state: 'ready', value: result.body });
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setLoad({ state: result.failure.status === 404 ? 'missing' : 'failed' });
  }, [code]);

  useEffect(() => {
    void fetchSet();
  }, [fetchSet]);

  if (load.state === 'loading') {
    return <DetailSkeleton label={t('feature-sets.loading-one')} slowLabel={tl('slow')} rows={5} />;
  }
  if (load.state === 'failed') {
    return (
      <LoadError
        className="flex flex-col items-start gap-3"
        message={t('feature-sets.load-one-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchSet()}
      />
    );
  }
  if (load.state === 'missing') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-fg-muted">{t('feature-sets.missing')}</p>
        <a className="font-medium text-link underline" href={FEATURE_SETS_PATH}>
          {t('feature-sets.editor.back')}
        </a>
      </div>
    );
  }
  const detail = load.value;
  if (canEdit && detail.status === 'active') {
    return (
      <FeatureSetEditor
        // A saved set is read again, so the editor starts from the new version.
        key={`${detail.id}-${detail.version ?? 0}-${saved}`}
        detail={detail}
        csrfToken={csrfToken}
        onSaved={() => {
          setSaved((n) => n + 1);
          toast.success(t('feature-sets.saved'), { id: 'feature-set-saved' });
          void fetchSet();
        }}
      />
    );
  }
  return <ReadOnlySet detail={detail} />;
}

function ReadOnlySet({ detail }: { readonly detail: FeatureSetDetail }) {
  const t = useTranslations('attributes');
  const { locales } = detail;
  const state = fromDetail(detail);
  const name = textIn(detail.names ?? null, locales.default, locales.default, detail.code);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-start gap-2">
        <a
          href={FEATURE_SETS_PATH}
          aria-label={t('feature-sets.editor.back')}
          title={t('feature-sets.editor.back')}
          className="inline-flex size-(--mp-size-control) shrink-0 items-center justify-center rounded-md text-icon hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="arrow-left" />
        </a>
        <PageHeader
          className="min-w-0 flex-1"
          actionsSlot={false}
          title={name}
          badges={
            <>
              <Badge tone={detail.status === 'active' ? 'success' : 'neutral'}>
                {t(`feature-sets.status.${detail.status}`)}
              </Badge>
              <Badge tone="neutral">
                {t('feature-sets.products', { count: detail.productCount })}
              </Badge>
            </>
          }
        />
      </div>
      {detail.status !== 'active' ? (
        <Banner tone="info">{t('feature-sets.status.archived')}</Banner>
      ) : null}
      {state.groups.length === 0 ? (
        <EmptyState size="compact" icon="columns" title={t('feature-sets.no-groups')} />
      ) : (
        state.groups.map((group) => (
          <section
            key={group.groupCode}
            aria-label={t('feature-sets.group', { group: group.groupCode })}
            className="flex min-w-0 flex-col rounded-lg border border-line bg-surface"
          >
            <h2 className="border-b border-line px-3 py-2 text-base font-semibold text-fg">
              {textIn(group.names, locales.default, locales.default, group.groupCode)}
            </h2>
            <ul className="divide-y divide-line">
              {group.entries.map((entry) => (
                <FeatureSetRow
                  key={entry.code}
                  entry={entry}
                  name={textIn(entry.names, locales.default, locales.default, entry.code)}
                  first
                  last
                  readOnly
                  actions={[]}
                  onLevel={() => undefined}
                  onUp={() => undefined}
                  onDown={() => undefined}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
