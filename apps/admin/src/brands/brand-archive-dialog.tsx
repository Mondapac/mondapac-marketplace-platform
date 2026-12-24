'use client';

import { Banner, Button, RadioGroup, SkeletonRows, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { BulkDecideDialog } from '../shared/paged-list/bulk-decide-dialog.tsx';
import { useBulkReason } from './brand-bulk-reasons.ts';
import { BrandMergeDialog } from './brand-merge-dialog.tsx';
import { API_BRANDS, API_BULK, BULK_MAX, type ArchiveImpact, type BrandStatus } from './types.ts';

export interface ArchiveRow {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly status: BrandStatus;
}

type Way = 'move' | 'leave';
type Read =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly products: number; readonly sellers: number };

/**
 * Archive of one brand or of the ticked ones (brands upgrade 2.5). It reads how many products of
 * this Market the brands have. With products it asks once, for all of them: move the products to
 * another brand (the same merge dialog, with its impact box and Undo) or leave them without a brand
 * (their typed names wait under Unlinked names). Without products there is nothing to ask. The
 * reason belongs to the archive, so it shows for that way only. A brand that got products after the
 * count was read is left alone by the server, which says so.
 */
export function BrandArchiveDialog({
  rows,
  showNote = false,
  csrfToken,
  onClose,
  onDone,
  onFinished,
}: {
  readonly rows: readonly ArchiveRow[];
  /** Says how many rows are ticked (opened from the list's bulk menu). */
  readonly showNote?: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Every brand was archived: the page says so in a toast. */
  readonly onDone: (count: number) => void;
  /** The server answered and the dialog is closing: the list or the page is read again. */
  readonly onFinished: () => void;
}) {
  const t = useTranslations('brands.archive');
  const tb = useTranslations('brands.bulk');
  const reasonText = useBulkReason();
  const going = rows.filter((row) => row.status !== 'archived');
  const tooMany = going.length > BULK_MAX;
  const ids = tooMany ? '' : going.map((row) => row.id).join(',');
  const [read, setRead] = useState<Read>(
    ids === '' ? { kind: 'ready', products: 0, sellers: 0 } : { kind: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);
  const [way, setWay] = useState<Way>('move');
  const [moving, setMoving] = useState(false);
  const [reason, setReason] = useState('');
  const answered = useRef(false);

  useEffect(() => {
    if (ids === '') return;
    let gone = false;
    void callApi<ArchiveImpact>('GET', `${API_BRANDS}/archive-impact?brandIds=${ids}`).then(
      (result) => {
        if (gone) return;
        if (!result.ok && result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setRead(
          result.ok
            ? {
                kind: 'ready',
                products: result.body.totals.products,
                sellers: result.body.totals.sellers,
              }
            : { kind: 'failed' },
        );
      },
    );
    return () => {
      gone = true;
    };
  }, [ids, attempt]);

  const retry = useCallback(() => {
    setRead({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  if (moving) {
    return (
      <BrandMergeDialog
        rows={going}
        csrfToken={csrfToken}
        onClose={onClose}
        onFinished={onFinished}
      />
    );
  }

  const count = going.length;
  const name = going[0]?.name ?? rows[0]?.name ?? '';
  const asks = read.kind === 'ready' && read.products > 0;
  const note = reason.trim();
  return (
    <BulkDecideDialog
      endpoint={API_BULK}
      action="archive"
      rows={going}
      title={t('title', { count, name })}
      body={
        read.kind === 'ready' && count > 0
          ? asks
            ? t('body-products', { count, products: read.products, sellers: read.sellers })
            : t('body', { count })
          : count === 0
            ? t('nothing')
            : t('body-page', { count })
      }
      confirm={way === 'move' && asks ? t('choose') : t('confirm', { count })}
      confirmVariant={way === 'move' && asks ? 'primary' : 'destructive-solid'}
      showNote={showNote}
      ready={read.kind === 'ready' && count > 0 && !tooMany}
      {...(way === 'move' && asks ? { confirmInstead: () => setMoving(true) } : {})}
      fields={
        tooMany ? (
          <Banner tone="attention">{tb('merge.too-many', { max: BULK_MAX })}</Banner>
        ) : read.kind === 'loading' ? (
          <SkeletonRows label={t('loading')} rows={2} />
        ) : read.kind === 'failed' ? (
          <Banner tone="critical">
            <p className="m-0">{t('failed')}</p>
            <Button className="mt-2" variant="secondary" onClick={retry}>
              {t('retry')}
            </Button>
          </Banner>
        ) : count === 0 ? undefined : (
          <>
            {asks ? (
              <RadioGroup
                legend={t('question')}
                name="archive-products"
                value={way}
                options={[
                  { value: 'move', label: t('move'), help: t('move-help') },
                  { value: 'leave', label: t('leave'), help: t('leave-help') },
                ]}
                onChange={(value) => setWay(value as Way)}
              />
            ) : null}
            {asks && way === 'move' ? null : (
              <TextField
                label={tb('reason.label')}
                optionalLabel={tb('reason.optional')}
                help={t('reason-help', { count })}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value.replace(/[\r\n]+/g, ' '))}
              />
            )}
          </>
        )
      }
      extraBody={{
        ...(asks ? { products: 'unlink' } : {}),
        ...(note === '' ? {} : { reason: note }),
      }}
      reasonText={reasonText}
      describeSkipped={(entry) => rows.find((row) => row.id === entry.id)?.name ?? null}
      onAnswer={(answer) => {
        answered.current = true;
        const whole = answer.counts.skipped === 0 && answer.counts.failed === 0;
        if (whole) onDone(answer.counts.done);
        return whole;
      }}
      csrfToken={csrfToken}
      onClose={() => {
        // Read again at the close, not before: a page that reloads would take the counts away.
        if (answered.current) onFinished();
        onClose();
      }}
      onFinished={() => undefined}
    />
  );
}
