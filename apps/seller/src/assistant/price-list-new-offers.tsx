'use client';

import { Banner, Button, Card, CheckboxRow, LinkButton } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { afterSellPath, createErrorKey } from '../catalog/add-offer-dialog.tsx';
import { createDraftOffer, loadOfferDefaults } from '../catalog/draft-offers.ts';
import { IMPORT_BASE, IMPORT_ROOT, type ImportTemplate } from '../catalog/import/import-types.ts';
import { PREFILL_KEY, readPrefill } from '../catalog/quick-entry-prefill.ts';
import {
  newOfferRows,
  notOnPlatformRows,
  ownProductsCsv,
  prefillOf,
  type NewOfferRow,
} from './new-offers-logic.ts';
import type { ResultRow } from './price-list-logic.ts';

// The rows of a price list that are not Offers yet (seller assistant phase 1, PR 8). "Sell N
// products" makes a draft Offer for every Matched row and each Likely row the seller confirmed,
// with the same create as "Add offer" (the seller's usual condition and handling), then opens the
// quick entry table with the list's price and stock typed in, unsaved: the seller checks them and
// saves there, through the normal writes. "Not on Mondapac" rows go into the seller's own product
// import file (john's choice of 9 Dec 2026): the seller fills in the rest and imports it as always.

/**
 * Where the drafts open: always the quick entry table, which types in the list's values (a single
 * draft too, which "Add offer" would open on its Offer page).
 */
function quickEntryPath(offerIds: readonly string[]): string {
  return offerIds.length === 1 ? `/offers/new?ids=${offerIds[0] ?? ''}` : afterSellPath(offerIds);
}

export interface NewOffers {
  /** The confirm box of a Likely row ("This is my product"), else null. */
  readonly confirmBox: (row: ResultRow) => React.ReactNode;
  /** The section with the two actions; null when the list has neither kind of row. */
  readonly panel: React.ReactNode;
}

export function useNewOffers({
  rows,
  currency,
  csrfToken,
}: {
  readonly rows: readonly ResultRow[];
  readonly currency: string;
  readonly csrfToken: string;
}): NewOffers {
  const t = useTranslations('price-list.new');
  const tAdd = useTranslations('catalog.addOffer');
  const router = useRouter();
  const [confirmed, setConfirmed] = useState<ReadonlySet<number>>(new Set());
  const [made, setMade] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<
    readonly { productId: string; name: string; key: string }[]
  >([]);
  // Every draft this page made, to open them all when some creates were refused.
  const [madeIds, setMadeIds] = useState<readonly string[]>([]);
  const [fileState, setFileState] = useState<'idle' | 'failed' | 'done'>('idle');
  const running = useRef(false);

  const toSell = useMemo(
    () => newOfferRows(rows, confirmed).filter((row) => !made.has(row.productId)),
    [rows, confirmed, made],
  );
  const missing = useMemo(() => notOnPlatformRows(rows), [rows]);
  const likely = rows.filter((row) => row.match.status === 'likely' && row.match.product != null);

  async function sell() {
    if (running.current || toSell.length === 0) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    setRefused([]);
    const defaults = await loadOfferDefaults();
    if (defaults === 'signed-out') {
      window.location.assign('/session-ended');
      return;
    }
    if (defaults === 'failed') {
      setProblem(t('defaults-failed'));
      running.current = false;
      setBusy(false);
      return;
    }
    const created: { offerId: string; row: NewOfferRow }[] = [];
    const failed: { productId: string; name: string; key: string }[] = [];
    for (const row of toSell) {
      const { result, handlingSignedOut } = await createDraftOffer(row, defaults, csrfToken);
      if (handlingSignedOut || (!result.ok && result.failure.status === 401)) {
        window.location.assign('/session-ended');
        return;
      }
      if (result.ok) created.push({ offerId: result.body.offerId, row });
      else {
        failed.push({
          productId: row.productId,
          name: row.name,
          key: createErrorKey(result.failure.code),
        });
        // Too many requests: the next ones would be refused the same way.
        if (result.failure.code === 'request.throttled') break;
      }
    }
    running.current = false;
    setBusy(false);
    setMade((old) => new Set([...old, ...created.map((item) => item.row.productId)]));
    const allIds = [...madeIds, ...created.map((item) => item.offerId)];
    setMadeIds(allIds);
    if (created.length > 0) {
      try {
        const now = Date.now();
        // A first batch's values (when some creates failed) stay beside this batch's.
        const earlier = readPrefill(sessionStorage.getItem(PREFILL_KEY), currency, now);
        sessionStorage.setItem(
          PREFILL_KEY,
          JSON.stringify(prefillOf(created, currency, now, earlier)),
        );
      } catch {
        // No storage: the drafts open without the list's values, which the seller types.
      }
    }
    if (failed.length === 0 && created.length > 0) {
      router.push(quickEntryPath(allIds));
      return;
    }
    setRefused(failed);
  }

  async function ownFile() {
    setFileState('idle');
    const answer = await callApi<ImportTemplate>('GET', `${IMPORT_BASE}/template`);
    const template = answer.ok
      ? answer.body.modes.find((mode) => mode.mode === 'my-products')
      : undefined;
    if (template === undefined) {
      setFileState('failed');
      return;
    }
    const blob = new Blob([ownProductsCsv(template, missing)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'my-products-from-price-list.csv';
    link.click();
    // Some browsers start the download after this turn: the URL is freed a little later.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setFileState('done');
  }

  const confirmBox = (row: ResultRow) => {
    if (row.match.status !== 'likely' || row.match.product == null) return null;
    const product = row.match.product;
    return (
      <CheckboxRow
        label={t('confirm', { name: product.name ?? product.productCode })}
        checked={confirmed.has(row.line)}
        disabled={made.has(product.productId)}
        onChange={(event) => {
          const on = event.target.checked;
          setConfirmed((old) => {
            const next = new Set(old);
            if (on) next.add(row.line);
            else next.delete(row.line);
            return next;
          });
        }}
      />
    );
  };

  const matched = rows.some((row) => row.match.status === 'matched' && row.match.product != null);
  const panel =
    !matched && likely.length === 0 && missing.length === 0 ? null : (
      <Card>
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t('title')}</h2>
          {(matched || likely.length > 0) && (
            <div className="flex flex-col gap-2">
              <p className="text-sm">{t('sell-text', { likely: likely.length })}</p>
              <div>
                <Button
                  onClick={() => void sell()}
                  loading={busy}
                  loadingLabel={t('selling')}
                  disabled={!busy && toSell.length === 0}
                >
                  {t('sell', { count: toSell.length })}
                </Button>
              </div>
              {problem !== null && (
                <p role="alert" className="text-sm text-critical-fg">
                  {problem}
                </p>
              )}
              {refused.length > 0 && (
                <Banner tone="attention" title={t('refused-title', { count: refused.length })}>
                  <ul className="list-disc ps-5">
                    {refused.map((item) => (
                      <li key={item.productId}>
                        {`${item.name}: ${tAdd(`create-reason.${item.key}`)}`}
                      </li>
                    ))}
                  </ul>
                  {madeIds.length > 0 && (
                    <div className="mt-2">
                      <LinkButton variant="secondary" href={quickEntryPath(madeIds)}>
                        {t('open-made', { count: madeIds.length })}
                      </LinkButton>
                    </div>
                  )}
                </Banner>
              )}
            </div>
          )}
          {missing.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-sm">{t('own-text', { count: missing.length })}</p>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" onClick={() => void ownFile()}>
                  {t('own', { count: missing.length })}
                </Button>
                <LinkButton variant="secondary" href={IMPORT_ROOT}>
                  {t('own-import')}
                </LinkButton>
              </div>
              {fileState === 'failed' && (
                <p role="alert" className="text-sm text-critical-fg">
                  {t('own-failed')}
                </p>
              )}
              <p role="status" className="text-sm">
                {fileState === 'done' ? t('own-done') : ''}
              </p>
            </div>
          )}
        </div>
      </Card>
    );

  return { confirmBox, panel };
}
