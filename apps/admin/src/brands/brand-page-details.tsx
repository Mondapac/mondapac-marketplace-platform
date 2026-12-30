'use client';

import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCountries } from '../shared/code-words.ts';
import type { BrandTabProps } from './brand-page-fields.ts';
import { NAME_MAX } from './types.ts';

/**
 * The Details tab of the brand page: the name, the page address (it can change only while the
 * brand is new or a proposal) and the origin country. The short description is the source text of
 * the Translations tab.
 */
export function BrandDetailsTab({
  form,
  set,
  errorOf,
  editable,
  slugEditable,
  savedName,
}: BrandTabProps & {
  readonly slugEditable: boolean;
  /** The saved name of an existing brand, null on /new: a rename says the address stays. */
  readonly savedName: string | null;
}) {
  const t = useTranslations('brands.page');
  const tf = useTranslations('brands.form');
  const countries = useCountries();
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <TextField
        name="name"
        label={tf('name')}
        value={form.name}
        maxLength={NAME_MAX}
        readOnly={!editable}
        error={errorOf('name')}
        {...(!slugEditable && savedName !== null && form.name.trim() !== savedName
          ? { help: t('rename-keeps-address') }
          : {})}
        autoComplete="off"
        onChange={(event) => set('name', event.target.value)}
      />
      <TextField
        name="slug"
        label={tf('slug')}
        {...(slugEditable
          ? { help: tf('slug-help') }
          : editable
            ? { help: tf('slug-locked') }
            : {})}
        prefix="/brands/"
        value={form.slug}
        disabled={!slugEditable}
        error={errorOf('slug')}
        autoComplete="off"
        onChange={(event) => set('slug', event.target.value)}
      />
      <Select
        label={tf('origin')}
        placeholder={t('origin-none')}
        value={form.originCountry}
        disabled={!editable}
        error={errorOf('originCountry')}
        options={[{ value: '', label: t('origin-none') }, ...countries.options]}
        onChange={(event) => set('originCountry', event.target.value)}
      />
    </div>
  );
}
