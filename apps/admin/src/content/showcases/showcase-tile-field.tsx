'use client';

import { Button, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { CategoryChoices } from '../../catalog/product-form/category-choices.ts';
import { shortId } from './showcase-names.ts';

interface BrandsAnswer {
  readonly items: readonly { readonly id: string; readonly name: string }[];
}

const SEARCH_DELAY_MS = 300;

/**
 * The brands or categories of a hand-made brand or category showcase, in the order they show. A
 * brand is found by name (the catalogue's brand search; a name known only from a pick this visit,
 * else a short id); a category is picked from the category list, which names every id. Up, Down and
 * Remove work as in the product list.
 */
export function ShowcaseTileField({
  kind,
  ids,
  max,
  error,
  disabled,
  categories,
  brandNames,
  onChange,
}: {
  readonly kind: 'brand' | 'category';
  readonly ids: readonly string[];
  readonly max: number;
  readonly error: string | undefined;
  readonly disabled: boolean;
  /** The category list, for `kind` category (the editor loads it). */
  readonly categories: CategoryChoices;
  /** Names of brands by id (a lookup the editor runs, plus the brands picked in this visit). */
  readonly brandNames: {
    readonly nameOf: (id: string) => string | null;
    readonly remember: (id: string, name: string) => void;
  };
  readonly onChange: (ids: string[]) => void;
}) {
  const t = useTranslations('content.showcases.editor.tiles');
  const headingId = useId();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<BrandsAnswer['items']>([]);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const full = ids.length >= max;

  useEffect(() => {
    if (kind !== 'brand') return;
    const text = query.trim();
    if (text === '') {
      setFound([]);
      return;
    }
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      void callApi<BrandsAnswer>(
        'GET',
        `catalog/admin/brands?q=${encodeURIComponent(text)}&pageSize=8`,
      ).then((result) => {
        if (ticket !== latest.current) return;
        setFailed(!result.ok);
        if (result.ok) setFound(result.body.items);
      });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [kind, query]);

  const categoryName = (id: string): string | null => {
    if (categories.state !== 'ready') return null;
    const choice = categories.choices.find((one) => one.id === id);
    return choice === undefined ? null : choice.path.join(' › ');
  };
  const nameOf = (id: string): string =>
    (kind === 'brand' ? brandNames.nameOf(id) : categoryName(id)) ??
    t(`unnamed-${kind}`, { id: shortId(id) });
  const add = (id: string, name?: string) => {
    if (ids.includes(id) || full) return;
    if (name !== undefined) brandNames.remember(id, name);
    onChange([...ids, id]);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + by, 0, moved);
    onChange(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={headingId} className="text-sm font-medium text-fg">
          {t(`label-${kind}`)}
        </span>
        <span className="text-sm text-fg-muted">{t('count', { count: ids.length, max })}</span>
      </div>
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      {ids.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {ids.map((id, index) => {
            const name = nameOf(id);
            return (
              <li
                key={id}
                className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-1.5"
              >
                <span className="w-6 shrink-0 text-sm text-fg-muted">{index + 1}</span>
                <span className="min-w-[8rem] flex-1 break-words text-sm text-fg">{name}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={disabled || index === 0}
                  aria-label={t('up', { name })}
                  onClick={() => move(index, -1)}
                >
                  {t('up-text')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={disabled || index === ids.length - 1}
                  aria-label={t('down', { name })}
                  onClick={() => move(index, 1)}
                >
                  {t('down-text')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  aria-label={t('remove', { name })}
                  onClick={() => onChange(ids.filter((other) => other !== id))}
                >
                  {t('remove-text')}
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      {full ? (
        <p className="m-0 text-sm text-fg-muted">{t('full', { max })}</p>
      ) : kind === 'category' ? (
        <>
          <Select
            label={t('add-category')}
            value=""
            placeholder={categories.state === 'loading' ? t('loading') : t('choose-category')}
            disabled={disabled || categories.state !== 'ready'}
            options={
              categories.state === 'ready'
                ? categories.choices
                    .filter((choice) => !ids.includes(choice.id))
                    .map((choice) => ({ value: choice.id, label: choice.path.join(' › ') }))
                : []
            }
            onChange={(event) => {
              if (event.target.value !== '') add(event.target.value);
            }}
          />
          {categories.state === 'failed' ? (
            <p className="m-0 text-sm text-critical-fg">{t('categories-failed')}</p>
          ) : null}
        </>
      ) : (
        <>
          <TextField
            label={t('search-brand')}
            value={query}
            autoComplete="off"
            disabled={disabled}
            onChange={(event) => setQuery(event.target.value)}
          />
          {failed ? <p className="m-0 text-sm text-critical-fg">{t('search-failed')}</p> : null}
          <ul aria-live="polite" className="m-0 flex list-none flex-col gap-1 p-0">
            {found
              .filter((brand) => !ids.includes(brand.id))
              .map((brand) => (
                <li
                  key={brand.id}
                  className="flex min-w-0 items-center gap-2 rounded-md border border-line px-3 py-1.5"
                >
                  <span className="min-w-0 flex-1 truncate text-sm text-fg">{brand.name}</span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      add(brand.id, brand.name);
                      setQuery('');
                    }}
                  >
                    {t('add')}
                  </Button>
                </li>
              ))}
          </ul>
        </>
      )}
      {error === undefined ? null : <p className="m-0 text-sm text-critical-fg">{error}</p>}
    </div>
  );
}
