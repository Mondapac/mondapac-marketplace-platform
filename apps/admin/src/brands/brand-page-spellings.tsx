'use client';

import { Button, FilterChip, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { addAlias } from './brand-form.ts';
import type { BrandTabProps } from './brand-page-fields.ts';
import { ALIAS_MAX, NAME_MAX } from './types.ts';

/**
 * The Spellings tab of the brand page: the other spellings of the brand. A seller product whose
 * brand is typed like one of them links to this brand when it is published. They are saved with the
 * rest of the page.
 */
export function BrandSpellingsTab({ form, set, editable }: Omit<BrandTabProps, 'errorOf'>) {
  const t = useTranslations('brands.page');
  const [typed, setTyped] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);

  function addTyped() {
    const next = addAlias(form.aliases, typed, form.name);
    if (!next.ok) {
      setAliasError(next.error);
      return;
    }
    set('aliases', next.list);
    setTyped('');
    setAliasError(null);
  }

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <p className="m-0 text-sm text-fg-muted">{t('aliases.help', { max: ALIAS_MAX })}</p>
      {form.aliases.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('aliases.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label={t('aliases.title')}>
          {form.aliases.map((alias) => (
            <li key={alias} className="max-w-full">
              {editable ? (
                <FilterChip
                  label={alias}
                  removeLabel={t('aliases.remove', { alias })}
                  onRemove={() =>
                    set(
                      'aliases',
                      form.aliases.filter((other) => other !== alias),
                    )
                  }
                />
              ) : (
                <span className="inline-flex min-h-8 items-center rounded-full bg-muted px-3 text-sm">
                  {alias}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              name="alias"
              label={t('aliases.add-label')}
              value={typed}
              maxLength={NAME_MAX}
              error={
                aliasError === null
                  ? undefined
                  : t(`aliases.error.${aliasError}`, { max: ALIAS_MAX })
              }
              autoComplete="off"
              onChange={(event) => {
                setTyped(event.target.value);
                setAliasError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addTyped();
                }
              }}
            />
          </div>
          <Button variant="secondary" onClick={addTyped}>
            {t('aliases.add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
