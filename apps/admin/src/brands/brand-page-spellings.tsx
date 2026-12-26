'use client';

import { Button, FilterChip, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { addAlias } from './brand-form.ts';
import type { BrandTabProps } from './brand-page-fields.ts';
import { ALIAS_MAX, NAME_MAX, UNLINKED_PATH, brandPath, type BrandDetail } from './types.ts';
import { listText } from '../shared/intl.ts';

/** How many similar unlinked names the tab writes out. */
const NAMES_SHOWN = 3;

/**
 * The Spellings tab of the brand page: the other spellings of the brand. A seller product whose
 * brand is typed like one of them links to this brand when it is published. They are saved with the
 * rest of the page. The page keeps the spelling being typed, so Save adds one that was not added.
 * A live brand's saved spellings say how many products typed them, and similar names that are still
 * unlinked are named with a link. An archived brand shows the spellings a Restore brings back; those
 * of a merged one are with the other brand.
 */
export function BrandSpellingsTab({
  brand,
  form,
  set,
  editable,
  typed,
  typedError,
  onTyped,
}: Omit<BrandTabProps, 'errorOf'> & {
  /** The saved brand; null for a new one. */
  readonly brand: BrandDetail | null;
  readonly typed: string;
  readonly typedError: string | null;
  readonly onTyped: (value: string, error: string | null) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('brands.page');

  function addTyped() {
    const next = addAlias(form.aliases, typed, form.name);
    if (!next.ok) {
      onTyped(typed, next.error);
      return;
    }
    set('aliases', next.list);
    onTyped('', null);
  }

  if (brand?.status === 'archived') {
    return <ArchivedSpellings brand={brand} />;
  }

  const counts = new Map(
    brand?.status === 'active'
      ? brand.aliasProducts.map(({ alias, productCount }) => [alias, productCount])
      : [],
  );
  const labelOf = (alias: string): string => {
    const count = counts.get(alias);
    return count === undefined ? alias : t('aliases.with-products', { alias, count });
  };
  const unlinked = brand?.unlinkedNames ?? [];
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
                  label={labelOf(alias)}
                  removeLabel={t('aliases.remove', { alias })}
                  onRemove={() =>
                    set(
                      'aliases',
                      form.aliases.filter((other) => other !== alias),
                    )
                  }
                />
              ) : (
                <SpellingChip>{labelOf(alias)}</SpellingChip>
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
                typedError === null
                  ? undefined
                  : t(`aliases.error.${typedError}`, { max: ALIAS_MAX })
              }
              autoComplete="off"
              onChange={(event) => onTyped(event.target.value, null)}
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
      {unlinked.length === 0 ? null : (
        <p className="m-0 text-sm wrap-anywhere">
          {t('aliases.unlinked', {
            count: unlinked.length,
            more: Math.max(unlinked.length - NAMES_SHOWN, 0),
            names: listText(
              unlinked.slice(0, NAMES_SHOWN).map(({ name }) => `“${name}”`),
              pageLocale,
            ),
          })}{' '}
          <a className="text-link underline" href={UNLINKED_PATH}>
            {t('aliases.open-unlinked')}
          </a>
        </p>
      )}
    </div>
  );
}

function ArchivedSpellings({ brand }: { readonly brand: BrandDetail }) {
  const t = useTranslations('brands.page');
  const { mergedIntoId, archivedAliases } = brand;
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <p className="m-0 text-sm text-fg-muted">
        {mergedIntoId !== null
          ? t.rich('aliases.merged', {
              name: brand.mergedIntoName ?? t('another-brand'),
              link: (chunks) => (
                <a className="text-link underline" href={brandPath(mergedIntoId)}>
                  {chunks}
                </a>
              ),
            })
          : t(archivedAliases.length === 0 ? 'aliases.none' : 'aliases.archived')}
      </p>
      {mergedIntoId !== null || archivedAliases.length === 0 ? null : (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label={t('aliases.title')}>
          {archivedAliases.map((alias) => (
            <li key={alias} className="max-w-full">
              <SpellingChip>{alias}</SpellingChip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A spelling that cannot be removed here. */
function SpellingChip({ children }: { readonly children: string }) {
  return (
    <span className="inline-flex min-h-8 max-w-full items-center rounded-full bg-muted px-3 text-sm wrap-anywhere">
      <bdi>{children}</bdi>
    </span>
  );
}
