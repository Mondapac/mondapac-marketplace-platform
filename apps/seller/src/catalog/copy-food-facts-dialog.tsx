'use client';

import { Banner, Button, Dialog, SearchField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { copiedFoodChanges, sourceContentOf, type CopiedFoodChange } from './copy-food-facts.ts';
import type { ProductsPage, ProductRow } from './products-list-types.ts';
import type { FormField, ProductView } from './types.ts';

/** The products the picker shows at most: one page of the seller's own list. */
const PICK_MAX = 25;
const SEARCH_WAIT_MS = 300;

type Step =
  | { readonly kind: 'pick' }
  | { readonly kind: 'reading'; readonly row: ProductRow }
  | { readonly kind: 'nothing'; readonly row: ProductRow }
  | { readonly kind: 'confirm'; readonly row: ProductRow; readonly changes: CopiedFoodChange[] };

const nameOf = (row: ProductRow) => row.name ?? row.draftName ?? row.productCode;

/**
 * "Copy from another product…" of the Food facts card (diet and allergen DA3): the seller picks
 * one of their own products, reads its food facts and, after a confirmation, puts them on this
 * form in place of the facts here. Nothing is saved: the seller checks the values against this
 * product's pack label and saves or submits as usual.
 */
export function CopyFoodFactsDialog({
  productId,
  foodFields,
  onApply,
  onClose,
}: {
  /** This product: never offered as its own source. */
  readonly productId: string;
  readonly foodFields: readonly FormField[];
  readonly onApply: (changes: readonly CopiedFoodChange[], from: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('catalog.edit.food-copy');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<readonly ProductRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [listFailed, setListFailed] = useState(false);
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const back = useRef<HTMLButtonElement>(null);
  const reads = useRef(0);

  // The confirm step takes focus on its safe button: the picked row is gone from the page.
  useEffect(() => {
    if (step.kind === 'confirm') back.current?.focus();
  }, [step.kind]);

  useEffect(() => {
    let live = true;
    const text = query.trim();
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams({
          view: 'all',
          sort: 'updated',
          direction: 'desc',
          page: '1',
          pageSize: String(PICK_MAX),
        });
        if (text !== '') params.set('q', text);
        void callApi<ProductsPage>('GET', `catalog/seller/products?${params.toString()}`).then(
          (result) => {
            if (!live) return;
            if (result.ok) {
              setListFailed(false);
              setRows(result.body.items.filter((row) => row.productId !== productId));
              setMore(result.body.total > result.body.items.length);
            } else {
              setListFailed(true);
              setRows([]);
            }
          },
        );
      },
      text === '' ? 0 : SEARCH_WAIT_MS,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, productId, attempt]);

  async function pick(row: ProductRow) {
    if (step.kind === 'reading') return;
    reads.current += 1;
    const mine = reads.current;
    setReadFailed(null);
    setStep({ kind: 'reading', row });
    const result = await callApi<ProductView>(
      'GET',
      `catalog/seller/products/${encodeURIComponent(row.productId)}`,
    );
    if (mine !== reads.current) return;
    if (!result.ok) {
      setReadFailed(nameOf(row));
      setStep({ kind: 'pick' });
      return;
    }
    const changes = copiedFoodChanges(sourceContentOf(result.body), foodFields);
    setStep(changes === null ? { kind: 'nothing', row } : { kind: 'confirm', row, changes });
  }

  const close = () => {
    // A read still on its way is dropped: nothing is applied after the dialog closed.
    reads.current += 1;
    onClose();
  };

  const status =
    step.kind === 'reading'
      ? t('reading', { name: nameOf(step.row) })
      : rows === null
        ? t('loading')
        : rows.length === 0 && !listFailed
          ? t('none-found')
          : more
            ? t('more')
            : '';

  const confirming = step.kind === 'confirm';
  return (
    <Dialog
      open
      title={t('title')}
      onClose={close}
      actions={
        <>
          {confirming ? (
            <Button ref={back} variant="secondary" onClick={() => setStep({ kind: 'pick' })}>
              {t('back')}
            </Button>
          ) : (
            <Button variant="secondary" onClick={close}>
              {t('cancel')}
            </Button>
          )}
          {confirming ? (
            <Button onClick={() => onApply(step.changes, nameOf(step.row))}>{t('confirm')}</Button>
          ) : null}
        </>
      }
    >
      {confirming ? (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm">{t('confirm-body', { name: nameOf(step.row) })}</p>
          <Banner tone="attention">{t('check-label')}</Banner>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-fg-secondary">{t('intro')}</p>
          <SearchField
            autoFocus
            label={t('search')}
            placeholder={t('search-placeholder')}
            value={query}
            maxLength={100}
            onChange={(event) => setQuery(event.target.value)}
          />
          <p className="m-0 text-sm text-fg-muted" role="status">
            {status}
          </p>
          {listFailed ? (
            <div className="flex flex-col items-start gap-2">
              <Banner tone="critical">{t('failed')}</Banner>
              <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
                {t('retry')}
              </Button>
            </div>
          ) : null}
          {readFailed === null ? null : (
            <Banner tone="critical">{t('read-failed', { name: readFailed })}</Banner>
          )}
          {step.kind === 'nothing' ? (
            <Banner tone="info">{t('nothing', { name: nameOf(step.row) })}</Banner>
          ) : null}
          {rows === null || rows.length === 0 ? null : (
            <ul role="list" aria-label={t('results')} className="m-0 flex flex-col p-0">
              {rows.map((row) => (
                <li key={row.productId} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    aria-disabled={step.kind === 'reading' ? true : undefined}
                    onClick={() => void pick(row)}
                    className="flex min-h-12 w-full flex-col items-start justify-center px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus aria-disabled:opacity-60"
                  >
                    <span className="font-medium text-fg wrap-anywhere">{nameOf(row)}</span>
                    <span className="font-mono text-sm text-fg-muted">{row.productCode}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}
