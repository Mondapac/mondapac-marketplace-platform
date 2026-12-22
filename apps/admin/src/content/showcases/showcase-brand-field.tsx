'use client';

import { Button, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';

interface BrandsAnswer {
  readonly items: readonly { readonly id: string; readonly name: string }[];
}

const SEARCH_DELAY_MS = 300;

/**
 * One brand, picked by name (the catalogue's brand search). The chosen brand shows by the name it
 * was picked with; after a reload that has no name, it shows by a short id until another is picked.
 */
export function ShowcaseBrandField({
  brandId,
  error,
  disabled,
  onChange,
}: {
  readonly brandId: string;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (brandId: string) => void;
}) {
  const t = useTranslations('content.showcases.editor.brand');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<BrandsAnswer['items']>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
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
  }, [query]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="m-0 text-sm font-medium text-fg">{t('label')}</p>
      <p className="m-0 text-sm text-fg">
        {brandId === '' ? t('none') : (picked ?? t('unnamed', { id: brandId.slice(0, 8) }))}
      </p>
      <TextField
        label={t('search')}
        value={query}
        autoComplete="off"
        disabled={disabled}
        onChange={(event) => setQuery(event.target.value)}
      />
      {failed ? <p className="m-0 text-sm text-critical-fg">{t('failed')}</p> : null}
      <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-live="polite">
        {found.map((brand) => (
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
                setPicked(brand.name);
                setQuery('');
                onChange(brand.id);
              }}
            >
              {t('use')}
            </Button>
          </li>
        ))}
      </ul>
      {error === undefined ? null : <p className="m-0 text-sm text-critical-fg">{error}</p>}
    </div>
  );
}
