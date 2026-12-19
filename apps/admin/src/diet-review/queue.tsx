'use client';

import { Banner, Button, Dialog, SidePanel } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { DietReviewDetailView } from './detail.tsx';
import { DietReviewList } from './list.tsx';
import {
  API_DIET_REVIEWS,
  dietReviewName,
  type DietReviewDetail,
  type DietReviewRow,
  type FoodNames,
} from './types.ts';

/** What the drawer holds: the row from the list, then its single read with the facts. */
type Opened =
  | { readonly kind: 'loading'; readonly row: DietReviewRow }
  | { readonly kind: 'ready'; readonly row: DietReviewDetail }
  | { readonly kind: 'failed'; readonly row: DietReviewRow };

/**
 * The Diet review page (diet and allergen DA3): the queue as a super list and the drawer a row
 * opens (a right-hand panel, full screen on a phone; focus trapped, Escape closes it and focus
 * goes back to the row). The drawer reads the row again with its facts; a decision leaves the row
 * and opens the next one of the page. Closing with a note typed asks first.
 */
export function DietReviewQueue({
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  canApprove,
  names,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly zone: string;
  readonly canApprove: boolean;
  readonly names: FoodNames;
}) {
  const t = useTranslations('diet-review.drawer');
  const [open, setOpen] = useState<Opened | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const rows = useRef<readonly DietReviewRow[]>([]);
  const reads = useRef(0);
  /** Notes typed per row id, so a reload of the same row (stale, already decided) keeps them. */
  const notes = useRef(new Map<string, string>());

  const read = useCallback(async (row: DietReviewRow) => {
    reads.current += 1;
    const mine = reads.current;
    setOpen({ kind: 'loading', row });
    setDirty((notes.current.get(row.id) ?? '') !== '');
    const result = await callApi<DietReviewDetail>('GET', `${API_DIET_REVIEWS}/${row.id}`);
    if (mine !== reads.current) return;
    if (result.ok) setOpen({ kind: 'ready', row: result.body });
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (result.failure.status === 404) {
      // The row is gone: nothing to retry, so the drawer closes and the list reads again.
      notes.current.delete(row.id);
      setDirty(false);
      setOpen(null);
      setRefresh((value) => value + 1);
    } else setOpen({ kind: 'failed', row });
  }, []);

  const onOpen = useCallback((row: DietReviewRow) => void read(row), [read]);
  const onRows = useCallback((read: readonly DietReviewRow[]) => {
    rows.current = read;
  }, []);
  const onCount = useCallback((value: number) => setCount(value), []);

  const closeNow = useCallback(() => {
    reads.current += 1;
    notes.current.clear();
    setDirty(false);
    setAsking(false);
    setOpen(null);
  }, []);
  const close = useCallback(() => {
    if (dirty) setAsking(true);
    else closeNow();
  }, [dirty, closeNow]);

  const decided = useCallback(
    (row: DietReviewRow) => {
      const list = rows.current;
      const at = list.findIndex((each) => each.id === row.id);
      const next = list[at + 1] ?? list[at - 1] ?? null;
      rows.current = list.filter((each) => each.id !== row.id);
      notes.current.delete(row.id);
      setDirty(false);
      setRefresh((value) => value + 1);
      if (next === null || at < 0) closeNow();
      else void read(next);
    },
    [read, closeNow],
  );

  useEffect(() => {
    if (open === null) setDirty(false);
  }, [open]);

  return (
    <div className="flex flex-col gap-4">
      <div aria-live="polite" className="sr-only">
        {count === null ? '' : t('count-live', { count })}
      </div>
      <DietReviewList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        csrfToken={csrfToken}
        zone={zone}
        canApprove={canApprove}
        refreshKey={refresh}
        onRows={onRows}
        onCount={onCount}
        onOpen={onOpen}
      />
      <SidePanel
        open={open !== null}
        onClose={close}
        title={t('title')}
        description={open === null ? undefined : dietReviewName(open.row)}
        closeLabel={t('close')}
      >
        {open === null ? null : open.kind === 'loading' ? (
          <p className="m-0 text-sm text-fg-muted" role="status">
            {t('loading')}
          </p>
        ) : open.kind === 'failed' ? (
          <div className="flex flex-col items-start gap-3">
            <Banner tone="critical">{t('unavailable')}</Banner>
            <Button variant="secondary" onClick={() => void read(open.row)}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <DietReviewDetailView
            key={`${open.row.id}-${open.row.version}`}
            row={open.row}
            names={names}
            csrfToken={csrfToken}
            zone={zone}
            canApprove={canApprove}
            onDirtyChange={setDirty}
            initialNote={notes.current.get(open.row.id)}
            onNoteChange={(note) => notes.current.set(open.row.id, note)}
            onDecided={() => decided(open.row)}
            onReload={() => {
              setRefresh((value) => value + 1);
              void read(open.row);
            }}
          />
        )}
      </SidePanel>
      <Dialog
        open={asking}
        title={t('discard')}
        onClose={() => setAsking(false)}
        initialFocus={keep}
        actions={
          <>
            <Button ref={keep} variant="secondary" onClick={() => setAsking(false)}>
              {t('discard-keep')}
            </Button>
            <Button variant="destructive-solid" onClick={closeNow}>
              {t('discard-confirm')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t('discard-body')}</p>
      </Dialog>
    </div>
  );
}
