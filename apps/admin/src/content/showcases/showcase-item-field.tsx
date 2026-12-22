'use client';

import { Button, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { shortId } from './showcase-names.ts';

interface Found {
  readonly productId: string;
  readonly name: string | null;
}
interface ProductsAnswer {
  readonly items: readonly {
    readonly productId: string;
    readonly name: string | null;
    readonly productCode: string;
  }[];
}

const SEARCH_DELAY_MS = 300;
const SEARCH_SIZE = 8;

/**
 * A list of products an admin picks by name: chosen products, pinned ones or excluded ones. A
 * search box finds products (the catalogue list's own search); each pick joins the list, which can
 * be reordered (when `ordered`) and emptied. Names come from `nameOf`; an id with no name shows as
 * a short id.
 */
export function ShowcaseItemField({
  label,
  help,
  error,
  ids,
  max,
  ordered,
  disabled,
  nameOf,
  remember,
  onChange,
  excludeIds = [],
}: {
  readonly label: string;
  readonly help?: string;
  readonly error?: string | undefined;
  readonly ids: readonly string[];
  readonly max: number;
  /** The order matters (chosen and pinned): Up and Down buttons show. */
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly nameOf: (id: string) => string | null;
  readonly remember: (id: string, name: string) => void;
  readonly onChange: (ids: string[]) => void;
  /** Products never offered as a pick (the product a related list belongs to). */
  readonly excludeIds?: readonly string[];
}) {
  const t = useTranslations('content.showcases.editor.items');
  const headingId = useId();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<readonly Found[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const latest = useRef(0);
  const full = ids.length >= max;

  useEffect(() => {
    const text = query.trim();
    if (text === '') {
      setFound([]);
      setState('idle');
      return;
    }
    const ticket = ++latest.current;
    setState('loading');
    const timer = setTimeout(() => {
      void callApi<ProductsAnswer>(
        'GET',
        `catalog/admin/products?view=active&q=${encodeURIComponent(text)}&pageSize=${SEARCH_SIZE}`,
      ).then((result) => {
        if (ticket !== latest.current) return;
        if (!result.ok) {
          setState('failed');
          return;
        }
        setFound(result.body.items.map((row) => ({ productId: row.productId, name: row.name })));
        setState('idle');
      });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const add = (item: Found) => {
    if (ids.includes(item.productId) || full) return;
    if (item.name !== null) remember(item.productId, item.name);
    onChange([...ids, item.productId]);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    const target = index + by;
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    onChange(next);
  };
  const choices = found.filter(
    (item) => !ids.includes(item.productId) && !excludeIds.includes(item.productId),
  );

  return (
    <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={headingId} className="text-sm font-medium text-fg">
          {label}
        </span>
        <span className="text-sm text-fg-muted">{t('count', { count: ids.length, max })}</span>
      </div>
      {help === undefined ? null : <p className="m-0 text-sm text-fg-muted">{help}</p>}
      {ids.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {ids.map((id, index) => {
            const name = nameOf(id) ?? t('unnamed', { id: shortId(id) });
            return (
              <li
                key={id}
                className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-1.5"
              >
                {ordered ? (
                  <span className="w-6 shrink-0 text-sm text-fg-muted">{index + 1}</span>
                ) : null}
                {/* At least 10rem for the name: on a phone the buttons move to a line of their own. */}
                <span className="min-w-0 flex-1 basis-40 truncate text-sm text-fg">{name}</span>
                <div className="ms-auto flex shrink-0 gap-2">
                  {ordered ? (
                    <>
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
                    </>
                  ) : null}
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
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {full ? (
        <p className="m-0 text-sm text-fg-muted">{t('full', { max })}</p>
      ) : (
        <>
          <TextField
            label={t('search')}
            value={query}
            autoComplete="off"
            disabled={disabled}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul aria-live="polite" className="m-0 flex list-none flex-col gap-1 p-0">
            {state === 'loading' ? (
              <li className="text-sm text-fg-muted">{t('searching')}</li>
            ) : state === 'failed' ? (
              <li className="text-sm text-critical-fg">{t('search-failed')}</li>
            ) : query.trim() !== '' && choices.length === 0 ? (
              <li className="text-sm text-fg-muted">{t('no-results')}</li>
            ) : (
              choices.map((item) => (
                <li
                  key={item.productId}
                  className="flex min-w-0 items-center gap-2 rounded-md border border-line px-3 py-1.5"
                >
                  <span className="min-w-0 flex-1 truncate text-sm text-fg">
                    {item.name ?? shortId(item.productId)}
                  </span>
                  <Button type="button" size="sm" disabled={disabled} onClick={() => add(item)}>
                    {t('add')}
                  </Button>
                </li>
              ))
            )}
          </ul>
        </>
      )}
      {error === undefined ? null : <p className="m-0 text-sm text-critical-fg">{error}</p>}
    </div>
  );
}
