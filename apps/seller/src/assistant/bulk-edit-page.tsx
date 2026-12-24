'use client';

import { Banner, Button, LinkButton, PageHeader, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { OfferListPage, OfferSellUnitsView } from '../catalog/types.ts';
import { CHANGE_SETS_PATH, pageCount, pageOf } from './price-list-logic.ts';
import { useStagedSuggestions } from './price-list-suggestions.tsx';
import { BIG_CHANGE_PERCENT, isBigChange, type Suggested } from './suggestions-logic.ts';

// The review page of a bulk edit (seller assistant phase 2, design section 6; john's choice of 9 Dec:
// a page of its own, not inline in the Offers list). The assistant prepared a change set from the
// seller's plain-language ask; this page shows only the Offers it changes, each value with the
// value now, the suggestion and the change, and the pricing preview. The seller keeps, changes or
// drops each one; "Save" sends them through the same price and stock writes as the Offer page (the
// version each value was read at, so nothing changed meanwhile is overwritten). A save of more than
// 50 values, a price change over 20% or stock taken to 0 asks for a second look first.

/** Offers on one page of the review. */
const OFFERS_PER_PAGE = 50;
/** The Offers list takes at most this many ids in one call. */
const NAMES_PER_CALL = 100;

type Filter = 'all' | 'big';

interface OfferGroup {
  readonly line: number;
  readonly offerId: string;
  readonly items: readonly Suggested[];
}

export function BulkEditPage({
  changeSetId,
  csrfToken,
}: {
  readonly changeSetId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('bulk-edit');
  const confirm = useConfirm();
  const [discarded, setDiscarded] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const [sizes, setSizes] = useState<Readonly<Record<string, string>>>({});

  const staged = useStagedSuggestions({
    usedFor: 'bulk-edit',
    changeSetId: discarded ? null : changeSetId,
    currency: '',
    csrfToken,
    onDiscard: () => askDiscard(),
    sizeLabel: (item) => sizes[`${item.offerId}:${item.variantId}`] ?? null,
  });
  const { items, texts, currency, ready, previewLinesOf } = staged;

  const groups = useMemo(() => {
    const byOffer = new Map<string, Suggested[]>();
    for (const item of items)
      byOffer.set(item.offerId, [...(byOffer.get(item.offerId) ?? []), item]);
    return [...byOffer.entries()].map(([offerId, own]): OfferGroup => ({
      offerId,
      items: own,
      line: own[0]?.line ?? 0,
    }));
  }, [items]);
  const bigGroups = useMemo(
    () =>
      groups.filter((group) =>
        group.items.some((item) => {
          const text = texts[item.key];
          return text !== undefined && isBigChange(item, text, currency);
        }),
      ),
    [groups, texts, currency],
  );
  const listed = filter === 'big' ? bigGroups : groups;
  const pages = pageCount(listed.length, OFFERS_PER_PAGE);
  const shown = pageOf(listed, page, OFFERS_PER_PAGE);
  const shownKey = shown.map((group) => group.offerId).join(',');

  // The names of the Offers shown (one call; the list answers only the seller's own Offers).
  useEffect(() => {
    const missing = shownKey.split(',').filter((id) => id !== '' && names[id] === undefined);
    if (missing.length === 0) return;
    let live = true;
    void (async () => {
      const ids = missing.slice(0, NAMES_PER_CALL).join(',');
      const answer = await callApi<OfferListPage>(
        'GET',
        `catalog/seller/offers?offerIds=${encodeURIComponent(ids)}&pageSize=${NAMES_PER_CALL}&page=1`,
        undefined,
        csrfToken,
      );
      if (!live) return;
      const found: Record<string, string> = {};
      // An Offer the list does not answer keeps a plain label; the page still works without names.
      for (const id of missing) found[id] = '';
      if (answer.ok) {
        for (const offer of answer.body.items) {
          found[offer.offerId] = offer.product.name ?? offer.product.productCode ?? '';
        }
      }
      setNames((old) => ({ ...old, ...found }));
    })();
    return () => {
      live = false;
    };
    // `names` is read only to skip what is known: a new name must not ask again.
  }, [shownKey, csrfToken]);

  // The size labels of the Offers shown that have several sizes in the set.
  useEffect(() => {
    const several = shown.filter(
      (group) =>
        new Set(group.items.map((item) => item.variantId)).size > 1 &&
        !group.items.some((item) => sizes[`${group.offerId}:${item.variantId}`] !== undefined),
    );
    if (several.length === 0) return;
    let live = true;
    void (async () => {
      const found: Record<string, string> = {};
      for (const group of several) {
        const answer = await callApi<OfferSellUnitsView>(
          'GET',
          `catalog/seller/offers/${group.offerId}/sell-units`,
          undefined,
          csrfToken,
        );
        if (!live) return;
        if (!answer.ok) continue;
        for (const unit of answer.body.units) {
          found[`${group.offerId}:${unit.variantId}`] = unit.label ?? unit.displaySku;
        }
      }
      setSizes((old) => ({ ...old, ...found }));
    })();
    return () => {
      live = false;
    };
    // `sizes` and `shown` are read only on a new page of Offers (`shownKey`).
  }, [shownKey, csrfToken]);

  // The prices of the page shown are previewed, and a changed one again once typing pauses.
  const shownLines = shown.map((group) => group.line).join(',');
  useEffect(() => {
    if (!ready || shownLines === '') return;
    const timer = setTimeout(() => previewLinesOf(shownLines.split(',').map(Number)), 400);
    return () => clearTimeout(timer);
  }, [ready, shownLines, previewLinesOf]);

  async function discard() {
    const answer = await callApi<unknown>(
      'DELETE',
      `${CHANGE_SETS_PATH}/${encodeURIComponent(changeSetId)}`,
      undefined,
      csrfToken,
    );
    if (answer.ok) {
      setDiscarded(true);
      staged.clear();
    } else setDiscardFailed(true);
  }
  const askDiscard = () =>
    confirm.ask({
      title: t('discard-title'),
      body: t('discard-body'),
      confirmLabel: t('discard-yes'),
      cancelLabel: t('discard-cancel'),
      onConfirm: () => void discard(),
    });

  const allSaved = staged.savedCount > 0 && staged.staged === 0;
  const nameOf = (offerId: string): string => {
    const known = names[offerId];
    return known === undefined || known === '' ? t('unnamed') : known;
  };

  return (
    <div className="flex flex-col gap-6">
      {confirm.dialog}
      <PageHeader
        title={t('title')}
        actions={
          <LinkButton variant="secondary" href="/offers">
            {t('to-offers')}
          </LinkButton>
        }
      />
      {discarded && <Banner tone="info">{t('discarded')}</Banner>}
      {!discarded && staged.loadFailed && (
        <Banner tone="attention" title={t('gone-title')}>
          {t('gone')}
        </Banner>
      )}
      {!discarded && allSaved && (
        <Banner tone="success">{t('saved', { count: staged.savedCount })}</Banner>
      )}
      {!discarded && staged.expired && !allSaved && (
        <Banner tone="attention">{t('expired')}</Banner>
      )}
      {!discarded && ready && !staged.expired && !allSaved && (
        <Banner tone="info" title={t('intro-title', { offers: groups.length })}>
          {t('intro')}{' '}
          <button type="button" className="underline" onClick={askDiscard}>
            {t('discard')}
          </button>
          {discardFailed && <span role="alert"> {t('discard-failed')}</span>}
        </Banner>
      )}
      {!discarded && !ready && !staged.loadFailed && (
        <p className="text-sm text-fg-muted">{t('loading')}</p>
      )}
      {!discarded && ready && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('filter')}>
            <Chip
              active={filter === 'all'}
              onClick={() => {
                setFilter('all');
                setPage(1);
              }}
            >
              {t('all', { count: groups.length })}
            </Chip>
            {bigGroups.length > 0 && (
              <Chip
                active={filter === 'big'}
                onClick={() => {
                  setFilter('big');
                  setPage(1);
                }}
              >
                {t('big', { count: bigGroups.length, percent: BIG_CHANGE_PERCENT })}
              </Chip>
            )}
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('none')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line border-y border-line">
              {shown.map((group) => (
                <li
                  key={group.offerId}
                  className="flex flex-col gap-2 py-3 md:grid md:grid-cols-[minmax(12rem,1fr)_2fr] md:gap-4"
                >
                  <a
                    href={`/offers/${encodeURIComponent(group.offerId)}`}
                    className="self-start font-medium text-link underline-offset-2 hover:underline"
                  >
                    {nameOf(group.offerId)}
                  </a>
                  {staged.fields(group.line, nameOf(group.offerId))}
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav className="flex items-center gap-3" aria-label={t('pages')}>
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('previous')}
              </Button>
              <span className="text-sm">{t('page', { page: Math.min(page, pages), pages })}</span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t('next')}
              </Button>
            </nav>
          )}
        </>
      )}
      {!discarded && staged.bar}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-11 rounded-full border px-3 py-1 text-sm ${active ? 'border-brand bg-brand-bg' : 'border-line'}`}
    >
      {children}
    </button>
  );
}
