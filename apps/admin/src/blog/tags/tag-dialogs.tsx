'use client';

import { Banner, Button, ConfirmAction, Dialog, RadioGroup, SearchField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { listText } from '../../shared/intl.ts';
import {
  API_TAGS,
  TAG_SEARCH_MAX,
  defaultKeep,
  deletePlan,
  tagAddress,
  type AdminTag,
  type TagListAnswer,
} from './tag-model.ts';

interface Preview {
  readonly live: number;
  readonly all: number;
  readonly overlap: number;
}

/** The distinct posts a merge would give, read again when the kept tag changes. */
function useMergePreview(
  targetId: string,
  sourceIds: readonly string[],
): Preview | 'failed' | null {
  const [preview, setPreview] = useState<Preview | 'failed' | null>(null);
  const key = sourceIds.join(',');
  useEffect(() => {
    setPreview(null);
    if (targetId === '' || key === '') return;
    let current = true;
    const params = new URLSearchParams({ targetId, sourceIds: key });
    void callApi<Preview>('GET', `${API_TAGS}/merge-preview?${params.toString()}`).then(
      (result) => {
        if (current) setPreview(result.ok ? result.body : 'failed');
      },
    );
    return () => {
      current = false;
    };
  }, [targetId, key]);
  return preview;
}

/**
 * Merge: keep one tag. The others' posts show under it, their addresses send visitors to it, and
 * their names in other languages and descriptions stay with them, not shown. Undone per tag from
 * the merged tag's menu. Two ways in: the bulk action (choose which ticked tag to keep) and a row's
 * Merge into… (search the tag to keep). The result line counts distinct posts.
 */
export function MergeDialog({
  sources,
  into = null,
  pending,
  error,
  onMerge,
  onClose,
}: {
  /** Bulk: the active ticked tags, one of which is kept. Into: the one row merged. */
  readonly sources: readonly AdminTag[];
  /** Merge into…: the row; the tag to keep is searched for. */
  readonly into?: AdminTag | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onMerge: (target: AdminTag, sources: readonly AdminTag[]) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.tags');
  const [keepId, setKeepId] = useState(into === null ? (defaultKeep(sources)?.id ?? '') : '');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<readonly AdminTag[]>([]);
  const [searched, setSearched] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  useEffect(() => {
    if (into === null) return;
    const text = q.trim();
    if (text === '') {
      setFound([]);
      setSearched(false);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: text, pageSize: '8', sort: 'posts' });
      void callApi<TagListAnswer>('GET', `${API_TAGS}?${params.toString()}`).then((result) => {
        if (!current) return;
        setSearched(true);
        setSearchFailed(!result.ok);
        setFound(result.ok ? result.body.items.filter((tag) => tag.id !== into.id) : []);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, into]);

  const candidates = into === null ? sources : found;
  const keep = candidates.find((tag) => tag.id === keepId) ?? null;
  const merged = into === null ? sources.filter((tag) => tag.id !== keepId) : [into];
  const preview = useMergePreview(
    keep?.id ?? '',
    merged.map((tag) => tag.id),
  );
  const title =
    into === null
      ? t('merge.title', { n: sources.length })
      : t('merge.into-title', { name: into.name });

  return (
    <Dialog
      open
      size="form"
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            disabled={keep === null || merged.length === 0}
            onClick={() => {
              if (keep !== null) onMerge(keep, merged);
            }}
          >
            {t('merge.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0">{t('merge.body')}</p>
        {into === null ? null : (
          <SearchField
            label={t('merge.search')}
            placeholder={t('merge.search-placeholder')}
            value={q}
            maxLength={TAG_SEARCH_MAX}
            onChange={(event) => setQ(event.target.value)}
          />
        )}
        {candidates.length > 0 ? (
          <RadioGroup
            legend={t('merge.keep')}
            name="tag-merge-keep"
            value={keepId}
            disabled={pending}
            options={candidates.map((tag) => ({
              value: tag.id,
              label: t(tag.hidden ? 'merge.option-hidden' : 'merge.option', {
                name: tag.name,
                n: tag.counts.all,
              }),
            }))}
            onChange={setKeepId}
          />
        ) : into !== null && searched ? (
          searchFailed ? (
            <Banner tone="critical">{t('merge.search-failed')}</Banner>
          ) : (
            <p className="m-0 text-sm text-fg-muted">{t('merge.no-match')}</p>
          )
        ) : null}
        {keep !== null ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-1 rounded-md border border-line bg-muted p-3 text-sm"
          >
            <p className="m-0 font-medium">
              {preview === null
                ? t('merge.result-loading', { name: keep.name })
                : preview === 'failed'
                  ? t('merge.result-failed', { name: keep.name })
                  : preview.overlap > 0
                    ? t('merge.result-overlap', {
                        name: keep.name,
                        n: preview.all,
                        overlap: preview.overlap,
                      })
                    : t('merge.result', { name: keep.name, n: preview.all })}
            </p>
            {merged.map((tag) => (
              <p key={tag.id} className="m-0 text-fg-muted" dir="ltr">
                {tagAddress(tag.slug)} → {tagAddress(keep.slug)}
              </p>
            ))}
          </div>
        ) : null}
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
      </div>
    </Dialog>
  );
}

/** Undo merge: the tag is active again; drafts saved since the merge keep the target. */
export function UnmergeDialog({
  tag,
  pending,
  error,
  onUnmerge,
  onClose,
}: {
  readonly tag: AdminTag;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onUnmerge: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.tags');
  return (
    <Dialog
      open
      title={t('unmerge.title', { name: tag.name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={onUnmerge}>
            {t('unmerge.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0">{t('unmerge.body')}</p>
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
      </div>
    </Dialog>
  );
}

/** Delete one tag no version ever named: the name is typed to confirm. */
export function DeleteDialog({
  tag,
  pending,
  error,
  onDelete,
  onClose,
}: {
  readonly tag: AdminTag;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.tags');
  return (
    <ConfirmAction
      open
      level={3}
      title={t('delete.title', { name: tag.name })}
      body={<p className="m-0">{t('delete.body')}</p>}
      rowName={tag.name}
      typeLabel={t('delete.type')}
      confirmLabel={t('delete.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      error={error}
      onConfirm={onDelete}
      onCancel={onClose}
    />
  );
}

/**
 * Delete of ticked tags: says first how many go and how many are skipped (used by posts), and
 * names the skipped ones. Only tags no version ever named are deleted.
 */
export function BulkDeleteDialog({
  rows,
  pending,
  error,
  onDelete,
  onClose,
}: {
  readonly rows: readonly AdminTag[];
  readonly pending: boolean;
  readonly error: string | null;
  readonly onDelete: (deleting: readonly AdminTag[]) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('blog.tags');
  const { deleting, skipping } = deletePlan(rows);
  return (
    <ConfirmAction
      open
      level={2}
      title={t('bulk-delete.title', { n: deleting.length })}
      body={
        <div className="flex flex-col gap-2">
          <p className="m-0">
            {skipping.length === 0
              ? t('bulk-delete.body', { n: deleting.length })
              : t('bulk-delete.body-skipped', { n: deleting.length, skipped: skipping.length })}
          </p>
          {skipping.length === 0 ? null : (
            <p className="m-0 text-sm text-fg-muted">
              {t('bulk-delete.skipped-names', {
                names: listText(
                  skipping.map((tag) => tag.name),
                  locale,
                ),
              })}
            </p>
          )}
        </div>
      }
      rowName=""
      confirmLabel={t('bulk-delete.confirm', { n: deleting.length })}
      cancelLabel={t('cancel')}
      pending={pending}
      confirmDisabled={deleting.length === 0}
      error={error}
      onConfirm={() => onDelete(deleting)}
      onCancel={onClose}
    />
  );
}
