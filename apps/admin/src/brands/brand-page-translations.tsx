'use client';

import { Badge, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { BrandTabProps } from './brand-page-fields.ts';
import { SUMMARY_MAX } from './types.ts';

/**
 * The Translations tab of the brand page. Today a brand has one short description, in English (its
 * source language), and the site shows it in every language; this tab holds it. The table of the
 * languages from Settings › Languages, each with its own text, comes with PR 3.2 of the upgrade.
 */
export function BrandTranslationsTab({ form, set, errorOf, editable }: BrandTabProps) {
  const t = useTranslations('brands.page.translations');
  const tf = useTranslations('brands.form');
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-fg">{t('source-language')}</span>
        <Badge tone="neutral">{t('source')}</Badge>
      </div>
      <TextAreaField
        name="summary"
        label={tf('summary')}
        optionalLabel={tf('optional')}
        help={t('help')}
        rows={4}
        value={form.summary}
        maxLength={SUMMARY_MAX}
        readOnly={!editable}
        error={errorOf('summary')}
        onChange={(event) => set('summary', event.target.value)}
      />
    </div>
  );
}
