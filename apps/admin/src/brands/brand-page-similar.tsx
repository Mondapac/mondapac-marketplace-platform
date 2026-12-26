'use client';

import { Button, LoadError, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { initialsOf } from './brand-initials.ts';
import {
  API_BRANDS,
  brandPath,
  logoThumbUrl,
  type SimilarBrand,
  type SimilarBrands,
} from './types.ts';
import { partsText } from '../shared/intl.ts';

type SimilarState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly similar: SimilarBrands };

/** Reads the live brands a proposal looks like, again when the proposal changes. */
function useSimilarBrands(brandId: string, reloadKey: string) {
  const [state, setState] = useState<SimilarState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let gone = false;
    void reloadKey;
    void callApi<SimilarBrands>('GET', `${API_BRANDS}/${brandId}/similar`).then((result) => {
      if (gone) return;
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setState(result.ok ? { kind: 'ready', similar: result.body } : { kind: 'failed' });
    });
    return () => {
      gone = true;
    };
  }, [brandId, reloadKey, attempt]);

  const retry = () => {
    setState({ kind: 'loading' });
    setAttempt((value) => value + 1);
  };
  return { state, retry };
}

/**
 * The Similar brands card of a proposal, on top of its Details tab (brands upgrade 4.2): the live
 * brands whose name or spelling is like the proposed one, the nearest first, with the logo, the
 * products and why each is similar. «Use this brand…» opens the merge dialog with that brand picked,
 * never a merge with one press. Like the header's decisions it waits while the page has unsaved
 * changes, and says why. A reader sees the brands without the button.
 */
export function SimilarBrandsCard({
  brandId,
  reloadKey,
  canEdit,
  dirty,
  onUse,
}: {
  readonly brandId: string;
  readonly reloadKey: string;
  readonly canEdit: boolean;
  readonly dirty: boolean;
  readonly onUse: (brand: SimilarBrand) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('brands.page.similar');
  const tl = useTranslations('load');
  const { state, retry } = useSimilarBrands(brandId, reloadKey);
  const titleId = useId();
  const waitId = useId();
  const total = state.kind === 'ready' ? state.similar.total : 0;
  const items = state.kind === 'ready' ? state.similar.items : [];
  const waits = canEdit && dirty && items.length > 0;

  const whyOf = (brand: SimilarBrand): string =>
    partsText(
      [
        t('products', { count: brand.productCount }),
        brand.similarity === 'close-spelling'
          ? t('why.close-spelling', { letters: brand.lettersApart ?? 1 })
          : t(`why.${brand.similarity}`),
        ...(brand.matchedAlias === null ? [] : [t('alias', { alias: brand.matchedAlias })]),
      ],
      pageLocale,
    );

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-lg border border-line bg-subtle p-4"
    >
      <h2 id={titleId} className="m-0 text-base font-semibold text-fg">
        {total === 0 ? t('title-plain') : t('title', { count: total })}
      </h2>
      {state.kind === 'loading' ? <SkeletonRows label={t('loading')} rows={2} /> : null}
      {state.kind === 'failed' ? (
        <LoadError className="" message={t('failed')} retryLabel={tl('retry')} onRetry={retry} />
      ) : null}
      {state.kind === 'ready' && items.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('none')}</p>
      ) : null}
      {items.length === 0 ? null : (
        <>
          {canEdit ? <p className="m-0 text-sm text-fg-muted">{t('help')}</p> : null}
          <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
            {items.map((brand) => (
              <li
                key={brand.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {brand.logoImageId === null ? (
                    <span
                      aria-hidden="true"
                      className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-fg-muted"
                    >
                      {initialsOf(brand.name)}
                    </span>
                  ) : (
                    // Decorative: the name beside it says which brand it is.
                    <img
                      src={logoThumbUrl(brand.logoImageId)}
                      alt=""
                      width={40}
                      height={40}
                      loading="lazy"
                      className="size-10 shrink-0 rounded-md border border-line bg-surface object-contain p-0.5"
                    />
                  )}
                  <div className="min-w-0">
                    <a
                      className="font-semibold wrap-anywhere text-link underline"
                      href={brandPath(brand.id)}
                    >
                      <bdi>{brand.name}</bdi>
                    </a>
                    <p className="m-0 text-sm wrap-anywhere text-fg-muted">{whyOf(brand)}</p>
                  </div>
                </div>
                {canEdit ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-start max-sm:min-h-11 sm:self-center"
                    aria-label={t('use-label', { name: brand.name })}
                    {...(waits ? { softDisabled: true, 'aria-describedby': waitId } : {})}
                    onClick={() => onUse(brand)}
                  >
                    {t('use')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {waits ? (
            <p id={waitId} className="m-0 text-sm text-fg-muted">
              {t('save-first')}
            </p>
          ) : null}
          {total > items.length ? (
            <p className="m-0 text-sm text-fg-muted">
              {t('more', { count: total - items.length })}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
