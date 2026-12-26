'use client';

import { Banner, Button, Dialog, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  API_BRANDS,
  API_UNLINKED,
  SOURCE_PAGE_SIZE,
  brandPath,
  type BrandPage,
  type BrandRow,
  type UnlinkedLinkAnswer,
  type UnlinkedNameRow,
} from './types.ts';
import { useBrandCall } from './use-brand-call.ts';

/**
 * Link one typed name to a live brand (design 5.1 «Link to»): the closest brand is picked first; a
 * search finds another live brand. On Link, every spelling of the name becomes an alias of the brand
 * and its unbranded products get the brand. The API checks the brand is still live.
 */
export function UnlinkedLinkDialog({
  row,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly row: UnlinkedNameRow;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (answer: UnlinkedLinkAnswer) => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('brands.unlinked.link');
  const tr = useTranslations();
  const call = useBrandCall(csrfToken);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly BrandRow[] | null>(null);
  const [targetId, setTargetId] = useState(row.closestBrand?.id ?? '');

  // The live brands, found by name after a short pause; the closest brand is always offered.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () => {
        const query = new URLSearchParams({ status: 'active', limit: String(SOURCE_PAGE_SIZE) });
        if (search.trim() !== '') query.set('search', search.trim());
        void callApi<BrandPage>('GET', `${API_BRANDS}?${query.toString()}`).then((result) => {
          if (current && result.ok) setFound(result.body.items);
        });
      },
      search === '' ? 0 : 300,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search]);

  const closest = row.closestBrand;
  const options = [
    ...(closest === null || search.trim() !== ''
      ? []
      : [{ value: closest.id, label: closest.name }]),
    ...(found ?? [])
      .filter((brand) => brand.id !== closest?.id || search.trim() !== '')
      .map((brand) => ({ value: brand.id, label: brand.name })),
  ];
  // A brand the new search no longer lists is not kept: Link must not act on it unseen.
  const picked = options.some((option) => option.value === targetId) ? targetId : '';

  async function link() {
    if (picked === '') return;
    const answer = await call.run<UnlinkedLinkAnswer>('POST', `${API_UNLINKED}/link`, {
      nameKey: row.nameKey,
      brandId: picked,
    });
    if (answer.ok) onDone(answer.body);
  }

  const problem = call.problem;
  return (
    <Dialog
      open
      title={t('title', { name: row.name })}
      onClose={onClose}
      initialFocus={cancelRef}
      actions={
        <>
          <Button ref={cancelRef} variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onStale}>{tr('brands.form.reload')}</Button>
          ) : (
            <Button
              loading={call.pending}
              disabled={call.pending || picked === ''}
              onClick={() => void link()}
            >
              {t('yes')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null ? null : (
          <Banner tone="critical">
            <p className="m-0">{tr(problem.key)}</p>
            {/* A spelling another brand holds (alias-taken): name that brand, with its page. */}
            {problem.others.length === 0 ? null : (
              <ul className="mt-2 list-disc ps-5">
                {problem.others.map((other) => (
                  <li key={other.id} className="break-words">
                    <a className="text-link underline" href={brandPath(other.id)}>
                      <bdi>{other.name}</bdi>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Banner>
        )}
        <p>{t('body', { count: row.spellingCount, products: row.productCount })}</p>
        <TextField
          label={t('search')}
          maxLength={100}
          value={search}
          disabled={call.pending}
          onChange={(event) => setSearch(event.target.value)}
        />
        {found !== null && options.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('none')}</p>
        ) : (
          <Select
            label={t('target')}
            placeholder={t('pick')}
            value={picked}
            options={options}
            disabled={call.pending}
            onChange={(event) => setTargetId(event.target.value)}
          />
        )}
      </div>
    </Dialog>
  );
}
