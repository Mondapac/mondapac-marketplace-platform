'use client';

import { Button, DetailSkeleton, EmptyState, LinkButton, LoadError } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { API_CATEGORIES, type DetailBody, type ImpactBody } from './types.ts';

/** A count, "at least" when the API stopped counting at its time bound. */
function useCount(complete: boolean) {
  const t = useTranslations('categories');
  // "at least 0" says nothing a plain 0 does not.
  return (n: number) => (complete || n === 0 ? String(n) : t('at-least', { n }));
}

function Row({ term, children }: { readonly term: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-2">
      <dt className="text-sm text-fg-muted">{term}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function ProductsTab({
  body,
  viewProducts,
  moveProducts,
}: {
  readonly body: DetailBody;
  /** The products list filtered by this category (the category's own page). */
  readonly viewProducts?: string;
  /** Move its products…, beside the products themselves, off with the reason when it cannot run. */
  readonly moveProducts?: {
    readonly disabled: boolean;
    readonly reason: string | null;
    readonly onClick: () => void;
  };
}) {
  const t = useTranslations('categories');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [impact, setImpact] = useState<ImpactBody | null>(null);
  const id = body.category.id;

  const fetchImpact = useCallback(async () => {
    setLoad('loading');
    const result = await callApi<ImpactBody>(
      'GET',
      `${API_CATEGORIES}/${id}/impact?action=archive`,
    );
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad('failed');
      return;
    }
    setImpact(result.body);
    setLoad('ready');
  }, [id]);

  useEffect(() => {
    void fetchImpact();
  }, [fetchImpact]);

  const count = useCount(impact?.complete ?? true);
  if (load === 'loading') {
    return (
      <DetailSkeleton
        label={t('details.loading')}
        slowLabel={tl('slow')}
        rows={6}
        title={false}
        framed={false}
      />
    );
  }
  if (load === 'failed' || impact === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('products.load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchImpact()}
      />
    );
  }
  if (impact.products === 0) {
    return (
      <div className="flex flex-col gap-3">
        <EmptyState icon="package" title={t('products.empty')} />
        <ProductActions viewProducts={viewProducts} moveProducts={moveProducts} direct={0} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{t('products.intro')}</p>
      <dl className="m-0">
        <Row term={t('products.products')}>{count(impact.products)}</Row>
        <Row term={t('products.direct')}>{count(impact.directProducts)}</Row>
        <Row term={t('products.offers')}>{count(impact.offers)}</Row>
        <Row term={t('products.listed')}>{count(impact.listedOffers)}</Row>
        <Row term={t('products.tagged')}>{count(impact.offersWithActiveTag)}</Row>
        <Row term={t('products.descendants')}>{impact.descendants}</Row>
      </dl>
      <ProductActions
        viewProducts={viewProducts}
        moveProducts={moveProducts}
        direct={impact.directProducts}
      />
    </div>
  );
}

function ProductActions({
  viewProducts,
  moveProducts,
  direct,
}: {
  /** The published products that sit directly in the category: what Move its products… moves. */
  readonly direct: number;
  readonly viewProducts: string | undefined;
  readonly moveProducts:
    | {
        readonly disabled: boolean;
        readonly reason: string | null;
        readonly onClick: () => void;
      }
    | undefined;
}) {
  const t = useTranslations('categories.products');
  if (viewProducts === undefined && moveProducts === undefined) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-3">
        {viewProducts === undefined ? null : (
          <LinkButton variant="secondary" href={viewProducts}>
            {t('view')}
          </LinkButton>
        )}
        {moveProducts === undefined ? null : (
          <div className="flex flex-col gap-1">
            <Button
              variant="secondary"
              disabled={moveProducts.disabled}
              {...(moveProducts.reason === null
                ? {}
                : { 'aria-describedby': 'move-products-reason' })}
              onClick={moveProducts.onClick}
            >
              {t('move')}
            </Button>
            <span className="text-sm text-fg-muted">{t('move-count', { count: direct })}</span>
            {moveProducts.reason === null ? null : (
              <span id="move-products-reason" className="text-sm text-fg-muted">
                {moveProducts.reason}
              </span>
            )}
          </div>
        )}
      </div>
      {viewProducts === undefined ? null : (
        <p className="m-0 text-sm text-fg-muted">{t('view-note')}</p>
      )}
    </div>
  );
}
