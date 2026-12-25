'use client';

import { Button, SearchSelect, type SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useOwnProductNames, useOwnProductSearch } from '../own-products.ts';

/**
 * The seller's own products, picked by name: a search of the Offers on sale, several ticked at
 * once, each pick a chip with its own remove button. Without the right to read products the picks
 * stay as they are and the field says so.
 */
export function ProductField({
  label,
  help,
  error,
  noAccess,
  ids,
  max,
  allowed,
  disabled,
  marketId,
  onChange,
  onNames,
}: {
  readonly label: string;
  readonly help: string;
  readonly error: string | undefined;
  /** What it says without the right to read products, in place of the count of the picks. */
  readonly noAccess?: string | undefined;
  readonly ids: readonly string[];
  readonly max: number;
  readonly allowed: boolean;
  readonly disabled: boolean;
  readonly marketId: string;
  readonly onChange: (ids: readonly string[]) => void;
  /** The names of the picks, each time they are read: a bundle names its products elsewhere. */
  readonly onNames: (names: Readonly<Record<string, string>>) => void;
}) {
  const t = useTranslations('discounts.form.products');
  const names = useOwnProductNames(ids, marketId, allowed);
  const search = useOwnProductSearch(marketId);
  const { known } = names;
  useEffect(() => {
    onNames(Object.fromEntries([...known].map(([id, option]) => [id, option.label])));
  }, [known, onNames]);
  if (!allowed) {
    return (
      <p className="text-sm text-fg-muted">{noAccess ?? t('no-access', { count: ids.length })}</p>
    );
  }
  const optionOf = (id: string): SearchSelectOption =>
    names.known.get(id) ?? {
      value: id,
      label: t(names.missing.has(id) ? 'gone' : names.failed ? 'unknown' : 'loading-one'),
    };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <SearchSelect
        multiple
        keepOrder
        alwaysSearch
        label={label}
        help={help}
        error={error}
        placeholder={t(max === 1 ? 'choose-one' : 'choose')}
        disabled={disabled}
        max={max}
        doneLabel={t('done')}
        footer={t(search.more ? 'count-more' : 'count', { count: ids.length, max })}
        options={[...search.found.values()]}
        optionsFor={search.answers}
        loading={search.kind === 'loading'}
        loadError={search.kind === 'failed' ? t('failed') : undefined}
        onRetry={() => void search.search(search.query)}
        onSearch={(text) => void search.search(text)}
        labels={{
          search: t('search'),
          noResults: t('no-results'),
          loading: t('loading'),
          retry: t('retry'),
          remove: (name) => t('remove', { name }),
          limitReached: (limit) => t('limit', { max: limit }),
          none: t('none'),
        }}
        value={ids.map(optionOf)}
        onChange={(next) => {
          names.remember(
            new Map([...search.found].filter(([id]) => next.some((option) => option.value === id))),
          );
          onChange(next.map((option) => option.value));
        }}
      />
      {names.failed ? (
        <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm text-critical-fg">
          {t('names-failed')}
          <Button type="button" variant="link" size="sm" onClick={names.retry}>
            {t('retry')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
