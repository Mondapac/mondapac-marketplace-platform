'use client';

import { Badge, Banner, Button, EmptyState, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { brandProblemOf } from './brand-errors.ts';
import { callApi } from '../api/client.ts';
import { BrandMergeDialog } from './brand-merge-dialog.tsx';
import { API_QUEUE, brandPath, previewUrl, type QueueBrand, type QueueGroup } from './types.ts';

/** Two letters for a brand without a logo (the Brands list's monogram). */
const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, 2)
    .map((word) => (Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0] ?? '').toUpperCase())
    .join('');

/** The live brand with the most products: the likeliest one to keep. */
export function defaultTarget(group: QueueGroup): string {
  const live = group.brands.filter((brand) => brand.status === 'active');
  const best = [...live].sort((a, b) => b.productCount - a.productCount)[0];
  return best?.id ?? '';
}

/**
 * The merge queue: groups of brands whose names look like one brand. Each group offers the merge
 * into one live brand or keeps the brands apart. Nothing merges by itself. Merge… opens the panel's
 * one merge dialog (picker, «What happens», Undo in the toast) with the group's live brand that has
 * the most products as the brand to keep; any other live brand can be picked there.
 */
export function MergeQueue({
  groups,
  canEdit,
  csrfToken,
  onSettled,
}: {
  readonly groups: readonly QueueGroup[];
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /** A group was merged or kept apart: the lists and the counts are read again. */
  readonly onSettled: (groupKey: string) => void;
}) {
  const t = useTranslations('brands.queue');
  if (groups.length === 0) return <EmptyState icon="tag" title={t('empty')} />;
  return (
    <ul className="flex flex-col gap-4">
      {groups.map((group) => (
        <li key={group.groupKey}>
          <GroupCard
            group={group}
            canEdit={canEdit}
            csrfToken={csrfToken}
            onSettled={() => onSettled(group.groupKey)}
          />
        </li>
      ))}
    </ul>
  );
}

function GroupCard({
  group,
  canEdit,
  csrfToken,
  onSettled,
}: {
  readonly group: QueueGroup;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly onSettled: () => void;
}) {
  const t = useTranslations('brands.queue');
  const tr = useTranslations();
  const ts = useTranslations('brands.status');
  const [merging, setMerging] = useState(false);
  const [keepProblem, setKeepProblem] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);

  const live = group.brands.filter((brand) => brand.status !== 'archived');

  async function keepApart() {
    if (keeping) return;
    setKeeping(true);
    setKeepProblem(null);
    const result = await callApi<{ resolved: number }>(
      'POST',
      `${API_QUEUE}/dismiss`,
      { groupKey: group.groupKey },
      csrfToken,
    );
    setKeeping(false);
    if (result.ok) {
      toast.success(t('kept'));
      onSettled();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const problem = brandProblemOf(result.failure);
    setKeepProblem(problem.key);
    if (problem.reload) onSettled();
  }

  const line = (brand: QueueBrand) => (
    <li key={brand.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
      <span className="flex min-w-0 items-center gap-3">
        {brand.logoImageId === null ? (
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-fg-muted"
          >
            {initialsOf(brand.name)}
          </span>
        ) : (
          <img
            src={previewUrl('logo', brand.logoImageId)}
            alt={t('logo-alt', { name: brand.name })}
            width={40}
            height={40}
            loading="lazy"
            className="size-10 shrink-0 rounded-md border border-line bg-surface object-contain"
          />
        )}
        <a
          className="min-w-0 font-medium wrap-anywhere text-link underline"
          href={brandPath(brand.id)}
        >
          “{brand.name}”
        </a>
      </span>
      <span className="flex items-center gap-2 text-sm text-fg-muted">
        {brand.status === 'active' ? null : (
          <Badge tone={brand.status === 'draft' ? 'attention' : 'neutral'}>
            {ts(brand.status)}
          </Badge>
        )}
        <span className="tabular-nums">{t('products', { count: brand.productCount })}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{t('sellers', { count: brand.sellerCount })}</span>
      </span>
    </li>
  );

  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-base font-semibold text-fg">{t('title')}</h3>
      <p className="mt-1 text-sm text-fg-muted">{t('intro')}</p>
      <ul className="mt-2 divide-y divide-line-row">{group.brands.map(line)}</ul>
      {!canEdit ? (
        <p className="mt-3 text-fg-muted">{t('view-only')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {keepProblem === null ? null : <Banner tone="critical">{tr(keepProblem)}</Banner>}
          <div className="flex flex-wrap gap-3">
            <Button disabled={live.length === 0} onClick={() => setMerging(true)}>
              {t('merge')}
            </Button>
            <Button
              variant="secondary"
              loading={keeping}
              disabled={keeping}
              onClick={() => void keepApart()}
            >
              {t('keep-apart')}
            </Button>
          </div>
          <p className="text-sm text-fg-muted">{t('alias-note')}</p>
        </div>
      )}
      {merging ? (
        <BrandMergeDialog
          rows={live}
          initialTargetId={defaultTarget(group)}
          keepOne
          csrfToken={csrfToken}
          onClose={() => setMerging(false)}
          onFinished={onSettled}
        />
      ) : null}
    </section>
  );
}
