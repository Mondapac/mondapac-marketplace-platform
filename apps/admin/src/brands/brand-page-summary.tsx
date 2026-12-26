'use client';

import { Button, Card, Icon, LinkButton, LoadError } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { dayInZone } from '../shared/format.ts';
import { When } from '../shared/when.tsx';
import { useReturnableText } from './brand-undo-dialog.tsx';
import type { BrandFormState } from './brand-form.ts';
import { initialsOf } from './brand-initials.ts';
import { readyItems, type ReadyItem } from './brand-page-tabs.ts';
import {
  brandPath,
  previewUrl,
  productsHref,
  type BrandDetail,
  type BrandMerge,
  type BrandTranslationCounts,
} from './types.ts';
import { stands, type BrandMergesState } from './use-brand-merges.ts';

/** The merges into this brand that the Status card names; the rest are in History. */
const STATUS_MERGES = 3;

/**
 * The merge part of the Status card (brands upgrade 2.5). On a brand that was merged away: who
 * merged it and when, until when Undo is there and how many products can come back, or why Undo is
 * not offered. On a brand others were merged into: the newest of them that can still be undone.
 */
function MergeStatus({
  brand,
  merges,
  canEdit,
  zone,
  onUndo,
  onRetry,
}: {
  readonly brand: BrandDetail;
  readonly merges: BrandMergesState;
  readonly canEdit: boolean;
  readonly zone: string;
  readonly onUndo: (merge: BrandMerge) => void;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('brands.undo');
  const th = useTranslations('brands.history');
  const tl = useTranslations('load');
  const locale = useLocale();
  const returnable = useReturnableText();
  const day = (iso: string) => dayInZone(iso, locale, zone);
  const undoButton = (merge: BrandMerge) =>
    canEdit ? (
      <Button
        className="self-start"
        size="sm"
        variant="secondary"
        aria-label={t('open-for', { name: merge.source.name })}
        onClick={() => onUndo(merge)}
      >
        {t('open')}
      </Button>
    ) : null;

  if (merges.kind === 'loading') return null;
  if (brand.mergedIntoId === null) {
    if (merges.kind === 'failed') return null;
    const open = merges.items.filter((merge) => merge.role === 'target' && merge.canUndo);
    if (open.length === 0) return null;
    return (
      <div className="flex flex-col gap-3 border-t border-line pt-3 text-sm">
        <h4 className="m-0 text-sm font-semibold">{t('merged-in')}</h4>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {open.slice(0, STATUS_MERGES).map((merge) => (
            <li key={merge.mergeId} className="flex flex-col gap-1">
              <a className="wrap-anywhere text-link underline" href={brandPath(merge.source.id)}>
                <bdi>{merge.source.name}</bdi>
              </a>
              <span className="text-fg-muted">
                {t('until', { date: day(merge.here?.undoUntil ?? merge.mergedAt) })}
              </span>
              {undoButton(merge)}
            </li>
          ))}
        </ul>
        {open.length > STATUS_MERGES ? (
          <p className="m-0 text-fg-muted">
            {t('more-in-history', { count: open.length - STATUS_MERGES })}
          </p>
        ) : null}
      </div>
    );
  }
  if (merges.kind === 'failed') {
    return (
      <LoadError
        className="flex flex-col items-start gap-2 text-sm"
        message={t('load-failed')}
        retryLabel={tl('retry')}
        onRetry={onRetry}
      />
    );
  }
  const merge = merges.items.find((item) => item.role === 'source' && item.undoneAt === null);
  if (merge === undefined) return <p className="m-0 text-sm text-fg-muted">{t('no-record')}</p>;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm">
      <p className="m-0">
        {t('merged-by', {
          name: merge.mergedBy.displayName ?? th('who.former'),
          date: day(merge.here?.mergedAt ?? merge.mergedAt),
        })}
      </p>
      {merge.canUndo ? (
        <>
          <p className="m-0 font-semibold">
            {t('until', { date: day(merge.here?.undoUntil ?? merge.mergedAt) })}
          </p>
          <p className="m-0">{returnable(merge)}</p>
          {undoButton(merge)}
        </>
      ) : merge.undoBlockedBy !== null ? (
        <p className="m-0">
          {t.rich('blocked', {
            name: merge.target.name,
            link: (chunks) => (
              <a className="text-link underline" href={brandPath(merge.target.id)}>
                {chunks}
              </a>
            ),
          })}
        </p>
      ) : (
        <p className="m-0 text-fg-muted">
          {t(stands(merge) ? 'expired' : merge.here === null ? 'not-here' : 'undone-here')}
        </p>
      )}
    </div>
  );
}

/** The id of the «Ready for the site» card, for the phone line's «See what's missing». */
export const READY_ID = 'brand-ready';

/**
 * The side column of the brand page («Brand summary»): a small preview of the brand's card on the
 * site (header, logo, name, from what is on the page now), the products and sellers with View
 * products, the status and its dates, and «Ready for the site». Each line of that list that is not
 * done opens the tab that completes it.
 */
export function BrandSummary({
  brand,
  form,
  translations,
  sourceLanguage,
  zone,
  canEdit,
  merges,
  onUndo,
  onRetryMerges,
  onOpen,
}: {
  readonly brand: BrandDetail;
  readonly form: BrandFormState;
  /** The translations as the page would save them; null while the languages are not known. */
  readonly translations: BrandTranslationCounts | null;
  /** The English name of the source language, or empty when it is not known. */
  readonly sourceLanguage: string;
  readonly zone: string;
  readonly canEdit: boolean;
  readonly merges: BrandMergesState;
  readonly onUndo: (merge: BrandMerge) => void;
  readonly onRetryMerges: () => void;
  /** Opens the tab and the field that complete a line. */
  readonly onOpen: (item: ReadyItem) => void;
}) {
  const t = useTranslations('brands.page');
  const tb = useTranslations('brands');
  const items = readyItems(form, translations);
  const words = {
    done: translations?.done ?? 0,
    total: translations?.total ?? 0,
    language: sourceLanguage,
    known: sourceLanguage === '' ? 'no' : 'yes',
  };
  const done = items.filter((item) => item.done).length;
  const name = form.name.trim() === '' ? brand.name : form.name.trim();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card title={t('summary.preview')}>
        {/* Decorative: the name under it says which brand it is. */}
        <div aria-hidden="true" className="overflow-hidden rounded-md border border-line">
          {form.header === null ? (
            <div className="aspect-[4/1] w-full bg-muted" />
          ) : (
            <img
              src={previewUrl('header', form.header.imageId)}
              alt=""
              className="aspect-[4/1] w-full object-cover"
            />
          )}
          <div className="flex items-center gap-3 p-3">
            {form.logo === null ? (
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-fg-muted">
                {initialsOf(name)}
              </span>
            ) : (
              <img
                src={previewUrl('logo', form.logo.imageId)}
                alt=""
                className="size-10 shrink-0 rounded-md border border-line bg-surface object-contain p-0.5"
              />
            )}
            <span className="min-w-0 font-semibold wrap-anywhere text-fg">
              <bdi>{name}</bdi>
            </span>
          </div>
        </div>
        {/* No product has a proposed brand yet: the Status card says how many use its name. */}
        {brand.unbrandedProductCount !== null ? null : (
          <p className="m-0">
            {t('products.counts', {
              products: brand.publishedProductCount,
              sellers: brand.sellerCount,
            })}
          </p>
        )}
        <LinkButton variant="secondary" href={productsHref(brand)}>
          {tb('list.actions.products')}
        </LinkButton>
      </Card>
      <Card title={t('status.title')}>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-fg-muted">{t('status.status')}</dt>
          <dd className="m-0">{tb(`status.${brand.status}`)}</dd>
          {brand.proposedBySellerId === null ? null : (
            <>
              <dt className="text-fg-muted">{tb('proposed-by')}</dt>
              <dd className="m-0 break-words">
                <a className="text-link underline" href={`/sellers/${brand.proposedBySellerId}`}>
                  <bdi>{brand.proposedBySellerName ?? tb('seller-fallback')}</bdi>
                </a>
                {brand.unbrandedProductCount === null ? null : (
                  <span className="block text-fg-muted">
                    {t('products.name-uses', { count: brand.unbrandedProductCount })}
                  </span>
                )}
              </dd>
            </>
          )}
          {brand.mergedIntoId === null ? null : (
            <>
              <dt className="text-fg-muted">{t('status.merged-into')}</dt>
              <dd className="m-0 break-words">
                <a className="text-link underline" href={brandPath(brand.mergedIntoId)}>
                  <bdi>{brand.mergedIntoName ?? t('another-brand')}</bdi>
                </a>
              </dd>
            </>
          )}
          <dt className="text-fg-muted">{t('status.created')}</dt>
          <dd className="m-0">
            <When iso={brand.createdAt} missing={tb('not-set')} zone={zone} />
          </dd>
          <dt className="text-fg-muted">{t('status.updated')}</dt>
          <dd className="m-0">
            <When iso={brand.updatedAt} missing={tb('not-set')} zone={zone} />
          </dd>
        </dl>
        <MergeStatus
          brand={brand}
          merges={merges}
          canEdit={canEdit}
          zone={zone}
          onUndo={onUndo}
          onRetry={onRetryMerges}
        />
      </Card>
      {/* An archived brand is not on the site and cannot be changed: nothing to complete. */}
      {brand.status === 'archived' ? null : (
        <div id={READY_ID} tabIndex={-1} className="outline-none">
          <Card title={t('ready.title')}>
            <p className="m-0 text-sm text-fg-muted">
              {t('ready.count', { done, total: items.length })}
            </p>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {items.map((item) => (
                <li key={item.id} className="flex items-start gap-2 text-sm max-lg:items-center">
                  {item.done ? (
                    <Icon name="check" className="mt-0.5 size-4 shrink-0 text-success-fg" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="mx-0.5 mt-1 size-3 shrink-0 max-lg:mt-0 rounded-full border-2 border-fg-muted"
                    />
                  )}
                  {item.done ? (
                    <span>{t(`ready.done.${item.id}`, words)}</span>
                  ) : (
                    <button
                      type="button"
                      className="min-h-6 text-start text-link underline max-lg:min-h-11"
                      onClick={() => onOpen(item)}
                    >
                      {t(`ready.missing.${item.id}`, words)}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
