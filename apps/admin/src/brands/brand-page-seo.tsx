'use client';

import { SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { GooglePreview } from '../seo/previews.tsx';
import type { BrandFormState } from './brand-form.ts';
import type { BrandTabProps } from './brand-page-fields.ts';
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from './types.ts';

/** The site's host and the brand's address, as a search result shows them. */
function addressOf(storefrontOrigin: string | null, slug: string): string {
  const path = `/brands/${slug === '' ? '…' : slug}`;
  if (storefrontOrigin === null) return path;
  try {
    return `${new URL(storefrontOrigin).host}${path}`;
  } catch {
    return path;
  }
}

/**
 * The Search (SEO) tab of the brand page: the brand's own search title and description (in English
 * only: the site has one address for every language), «Hide from search engines», and roughly how
 * the page looks in a search result. An empty field means the automatic text, made from the name
 * and the short description; the preview shows that text then.
 */
export function BrandSeoTab({
  form,
  saved,
  set,
  errorOf,
  editable,
  storefrontOrigin,
}: BrandTabProps & {
  /** What is saved: a switch that differs from it is marked. */
  readonly saved: BrandFormState;
  readonly storefrontOrigin: string | null;
}) {
  const t = useTranslations('brands.page.seo');
  const tf = useTranslations('brands.form');
  const firstOf = (...texts: readonly string[]) =>
    texts.map((text) => text.trim()).find((text) => text !== '') ?? '';
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      <TextField
        name="seoTitle"
        label={t('title')}
        optionalLabel={tf('optional')}
        dir="ltr"
        lang="en"
        value={form.seoTitle}
        maxLength={SEO_TITLE_MAX}
        readOnly={!editable}
        help={`${form.seoTitle.length} / ${SEO_TITLE_MAX}`}
        error={errorOf('seoTitle')}
        autoComplete="off"
        onChange={(event) => set('seoTitle', event.target.value)}
      />
      <TextAreaField
        name="seoDescription"
        label={t('description')}
        optionalLabel={tf('optional')}
        rows={3}
        dir="ltr"
        lang="en"
        value={form.seoDescription}
        maxLength={SEO_DESCRIPTION_MAX}
        readOnly={!editable}
        counter={`${form.seoDescription.length} / ${SEO_DESCRIPTION_MAX}`}
        error={errorOf('seoDescription')}
        onChange={(event) => set('seoDescription', event.target.value)}
      />
      <SwitchRow
        label={t('noindex')}
        help={t('noindex-help')}
        disabled={!editable}
        checked={form.noindex}
        changed={form.noindex !== saved.noindex}
        onCheckedChange={(checked) => set('noindex', checked)}
      />
      <section aria-label={t('preview')} className="flex flex-col gap-2">
        <p className="m-0 text-sm font-medium text-fg">{t('preview')}</p>
        <GooglePreview
          address={addressOf(storefrontOrigin, form.slug.trim())}
          title={firstOf(form.seoTitle, form.name) || t('no-name')}
          description={firstOf(form.seoDescription, form.summary) || t('no-description')}
        />
        {form.noindex ? <p className="m-0 text-sm text-fg-muted">{t('preview-hidden')}</p> : null}
      </section>
    </div>
  );
}
