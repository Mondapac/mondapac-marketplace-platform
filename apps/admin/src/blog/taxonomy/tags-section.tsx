'use client';

import { Banner, Button, ConfirmAction, EmptyState, Menu, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { Taxonomy } from '../editor/types.ts';
import { API_BLOG_TAXONOMY } from '../types.ts';
import { SLUG_PATTERN, TAG_NAME_MAX, tagBody } from './taxonomy-model.ts';

const API_TAGS = `${API_BLOG_TAXONOMY}/tags`;
const TAG_SLUG_OK = (slug: string): boolean =>
  slug.length >= 2 && slug.length <= 40 && SLUG_PATTERN.test(slug);

type Tag = Taxonomy['tags'][number];

/** The error key of a refused call, under `blog.taxonomy.error`. */
function errorKey(status: number, code: string): string {
  switch (code) {
    case 'blog.tag-slug-taken':
      return 'slug-taken';
    case 'blog.tag-in-use':
      return 'in-use';
    case 'blog.tag-not-found':
      return 'gone';
    case 'validation.failed':
      return 'invalid';
    case 'access.denied':
      return 'denied';
    case 'request.throttled':
      return 'throttled';
    default:
      return status === 0 || status >= 500 ? 'unreachable' : 'unknown';
  }
}

/**
 * The Tags tab: add a tag (its address is made from the name when none is typed) and delete one
 * no post uses. The tags super list of blog upgrade PR 2.2 replaces this tab.
 */
export function TagsSection({
  tags,
  canEdit,
  csrfToken,
  reload,
}: {
  readonly tags: readonly Tag[];
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly reload: () => Promise<void>;
}) {
  const t = useTranslations('blog.taxonomy');
  const [running, setRunning] = useState<'tag' | 'delete' | null>(null);
  const busy = running !== null;
  const [error, setError] = useState<string | null>(null);
  const [tagName, setTagName] = useState('');
  const [tagSlug, setTagSlug] = useState('');
  const [tagSlugBad, setTagSlugBad] = useState(false);
  const [confirming, setConfirming] = useState<Tag | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function write(
    action: 'tag' | 'delete',
    method: 'POST' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<boolean> {
    if (busy) return false;
    setRunning(action);
    setError(null);
    const result = await callApi<unknown>(method, path, body, csrfToken);
    if (!result.ok) {
      setRunning(null);
      if (result.failure.status === 401) window.location.assign('/session-ended');
      else {
        const key = errorKey(result.failure.status, result.failure.code);
        setError(key);
        if (key === 'gone') {
          setConfirming(null);
          await reload();
        }
      }
      return false;
    }
    await reload();
    setRunning(null);
    return true;
  }

  async function addTag() {
    if (tagName.trim() === '') return;
    if (tagSlug.trim() !== '' && !TAG_SLUG_OK(tagSlug.trim())) {
      setTagSlugBad(true);
      return;
    }
    setTagSlugBad(false);
    if (await write('tag', 'POST', API_TAGS, tagBody(tagName, tagSlug))) {
      setTagName('');
      setTagSlug('');
      toast.success(t('tag-added'));
    }
  }

  async function remove(tag: Tag) {
    if (await write('delete', 'DELETE', `${API_TAGS}/${tag.id}`, undefined)) {
      setConfirming(null);
      toast.success(t('tag-deleted'));
      requestAnimationFrame(() => heading.current?.focus());
    }
  }

  return (
    <section
      aria-labelledby="tags-title"
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
    >
      <h2 id="tags-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">
        {t('tags')}
      </h2>
      {!canEdit ? <Banner tone="info">{t('read-only')}</Banner> : null}
      {error !== null && confirming === null ? (
        <Banner tone="critical">{t(`error.${error}`)}</Banner>
      ) : null}
      {tags.length === 0 ? (
        <EmptyState icon="tag" size="compact" title={t('tags-empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {tags.map((tag) => (
            <li key={tag.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex flex-col">
                <span className="font-medium">{tag.name}</span>
                <span className="text-sm text-fg-muted">{tag.slug}</span>
              </div>
              {canEdit ? (
                <Menu
                  label={t('actions-for', { name: tag.name })}
                  items={[
                    {
                      id: 'delete',
                      label: t('delete'),
                      tone: 'critical',
                      disabled: busy,
                      onSelect: () => {
                        setError(null);
                        setConfirming(tag);
                      },
                    },
                  ]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className="flex flex-col gap-4 rounded-lg border border-line p-4"
          aria-label={t('add-tag')}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void addTag();
          }}
        >
          <h3 className="text-base font-semibold">{t('add-tag')}</h3>
          <TextField
            label={t('tag-name')}
            value={tagName}
            maxLength={TAG_NAME_MAX}
            disabled={busy}
            onChange={(event) => setTagName(event.target.value)}
          />
          <TextField
            label={t('slug')}
            optionalLabel={t('optional')}
            help={t('tag-slug-help')}
            dir="ltr"
            maxLength={40}
            value={tagSlug}
            disabled={busy}
            error={tagSlugBad ? t('error.slug-format') : undefined}
            onChange={(event) => setTagSlug(event.target.value)}
          />
          <div>
            <Button
              type="submit"
              loading={running === 'tag'}
              disabled={(busy && running !== 'tag') || tagName.trim() === ''}
            >
              {t('add-tag')}
            </Button>
          </div>
        </form>
      ) : null}
      <ConfirmAction
        open={confirming !== null}
        level={3}
        title={t('delete-sure', { name: confirming?.name ?? '' })}
        body={<p>{t('delete-body')}</p>}
        rowName={confirming?.name ?? ''}
        typeLabel={t('delete-type')}
        confirmLabel={t('delete-confirm')}
        cancelLabel={t('cancel')}
        pending={running === 'delete'}
        error={confirming !== null && error !== null ? t(`error.${error}`) : null}
        onConfirm={() => {
          if (confirming !== null) void remove(confirming);
        }}
        onCancel={() => {
          setConfirming(null);
          setError(null);
        }}
      />
    </section>
  );
}
