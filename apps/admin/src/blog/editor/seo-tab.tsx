'use client';

import { TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { GooglePreview, SharePreview } from '../../seo/previews.tsx';
import { mediaUrl } from '../types.ts';
import type { Draft } from './editor-model.ts';
import { LIMITS } from './types.ts';

/**
 * The SEO tab of the post editor: the search title and description, and how the post looks in a
 * search result and as a shared link (the previews of the SEO settings page). An empty search
 * title or description falls back to the title and excerpt, as the site does.
 */
export function SeoTab({
  draft,
  disabled,
  onChange,
  invalid,
}: {
  readonly draft: Draft;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<Draft>) => void;
  /** Whether the API refused this path on the last save. */
  readonly invalid: (path: string) => boolean;
}) {
  const t = useTranslations('blog.editor');
  const title = draft.seoTitle.trim() || draft.title.trim() || t('seo.no-title');
  const description = draft.seoDescription.trim() || draft.excerpt.trim();
  const cover = draft.coverImageId.trim();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">{t('field.seo-help')}</p>
      <TextField
        label={t('field.seo-title')}
        optionalLabel={t('optional')}
        value={draft.seoTitle}
        maxLength={LIMITS.seoTitle}
        disabled={disabled}
        error={invalid('content.seoTitle') ? t('field.invalid') : undefined}
        onChange={(event) => onChange({ seoTitle: event.target.value })}
      />
      <TextAreaField
        label={t('field.seo-description')}
        optionalLabel={t('optional')}
        value={draft.seoDescription}
        rows={3}
        maxLength={LIMITS.seoDescription}
        disabled={disabled}
        error={invalid('content.seoDescription') ? t('field.invalid') : undefined}
        counter={`${draft.seoDescription.length} / ${LIMITS.seoDescription}`}
        onChange={(event) => onChange({ seoDescription: event.target.value })}
      />
      <section aria-label={t('seo.google')} className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t('seo.google')}</h3>
        <GooglePreview
          address={t('seo.address', { slug: draft.slug.trim() || '…' })}
          title={title}
          description={description}
        />
      </section>
      <section aria-label={t('seo.share')} className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t('seo.share')}</h3>
        <SharePreview
          imageId={cover === '' ? null : cover}
          {...(cover === '' ? {} : { imageSrc: mediaUrl(cover, 'large') })}
          alt={draft.coverAlt}
          site={t('seo.site')}
          title={title}
          description={description}
          emptyLabel={t('seo.no-cover')}
        />
      </section>
    </div>
  );
}
