'use client';

import { Card, Icon, LinkButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { When } from '../shared/when.tsx';
import type { BrandFormState } from './brand-form.ts';
import { readyItems, type ReadyItem } from './brand-page-tabs.ts';
import {
  brandPath,
  previewUrl,
  productsHref,
  type BrandDetail,
  type BrandTranslationCounts,
} from './types.ts';

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, 2)
    .map((word) => (Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0] ?? '').toUpperCase())
    .join('');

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
  onOpen,
}: {
  readonly brand: BrandDetail;
  readonly form: BrandFormState;
  /** The translations as the page would save them; null while the languages are not known. */
  readonly translations: BrandTranslationCounts | null;
  /** The English name of the source language, or empty when it is not known. */
  readonly sourceLanguage: string;
  readonly zone: string;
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
            <span className="min-w-0 font-semibold wrap-anywhere text-fg">{name}</span>
          </div>
        </div>
        <p className="m-0">
          {t('products.counts', {
            products: brand.publishedProductCount,
            sellers: brand.sellerCount,
          })}
        </p>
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
                  {brand.proposedBySellerName ?? tb('seller-fallback')}
                </a>
              </dd>
            </>
          )}
          {brand.mergedIntoId === null ? null : (
            <>
              <dt className="text-fg-muted">{tb('merged-into')}</dt>
              <dd className="m-0 break-words">
                <a className="text-link underline" href={brandPath(brand.mergedIntoId)}>
                  {brand.mergedIntoName ?? tb('merged-into')}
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
      </Card>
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
    </div>
  );
}
