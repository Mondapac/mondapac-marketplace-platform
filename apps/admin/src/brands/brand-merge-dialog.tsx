'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { ShowcaseBrandField as BrandPickerField } from '../content/showcases/showcase-brand-field.tsx';
import { BulkDecideDialog, type BulkAnswer } from '../shared/paged-list/bulk-decide-dialog.tsx';
import { MergeImpactBox, useMergeImpact } from './brand-merge-impact.tsx';
import { useBulkReason } from './brand-bulk-reasons.ts';
import { useMergeToast } from './brand-undo.ts';
import { API_BULK, BULK_MAX, type BrandStatus } from './types.ts';

/** What the dialog needs of a brand that is merged away. */
export interface MergeRow {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  /** `archived` comes from a refused Restore: that brand has no products and stays archived. */
  readonly status?: BrandStatus;
}

interface MergeAnswer extends BulkAnswer {
  readonly mergeIds?: readonly string[];
  readonly productsMoved?: number;
}

/**
 * The one merge dialog of the panel (brands upgrade 2.5): the brand to keep, picked with the shared
 * brand picker, then «What happens» for it, read from the server; the merge waits for that answer.
 * It serves the row menu, the ticked rows, the brand page, the Archive dialog («Move them to
 * another brand») and the Duplicates page (`keepOne`: the brand to keep may be one of `rows`, which
 * is then not merged). A full success closes it and says so in a toast with Undo; when some brands
 * were left alone the counts are told here first, and the toast comes when it is closed.
 */
export function BrandMergeDialog({
  rows,
  initialTargetId = '',
  keepOne = false,
  showNote = false,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly rows: readonly MergeRow[];
  readonly initialTargetId?: string;
  readonly keepOne?: boolean;
  /** Says how many rows are ticked (opened from the list's bulk menu or a row). */
  readonly showNote?: boolean;
  readonly csrfToken: string;
  /** Closed with nothing decided. */
  readonly onClose: () => void;
  /** The server answered and the dialog is closing; also after an Undo from the toast. */
  readonly onFinished: () => void;
}) {
  const t = useTranslations('brands.bulk.merge');
  const reasonText = useBulkReason();
  const [target, setTarget] = useState({ id: initialTargetId, name: '' });
  const sources = keepOne ? rows.filter((row) => row.id !== target.id) : rows;
  const tooMany = sources.length > BULK_MAX;
  const { state, retry } = useMergeImpact(
    tooMany ? '' : target.id,
    sources.map((row) => row.id),
  );
  const impact = state.kind === 'ready' ? state.impact : null;
  // The brands the server would refuse are named in the box and left out of the request.
  const refused = new Set(
    impact?.sources.filter((source) => source.refusal !== null).map((source) => source.id),
  );
  const going = sources.filter((row) => !refused.has(row.id));
  const merged = useMergeToast(csrfToken, onFinished);
  const answered = useRef<MergeAnswer | null>(null);

  const count = going.length;
  const first = going[0] ?? sources[0];
  const name = first?.name ?? '';
  const alone = sources.length === 1 && first?.status === 'archived';
  const targetName = impact?.target.name ?? target.name;

  const finish = () => {
    const answer = answered.current;
    if (answer === null) {
      onClose();
      return;
    }
    if (answer.counts.done > 0) {
      merged({
        mergeIds: answer.mergeIds ?? [],
        count: answer.counts.done,
        productsMoved: answer.productsMoved ?? 0,
        targetName,
      });
    }
    onFinished();
    onClose();
  };

  return (
    <BulkDecideDialog
      endpoint={API_BULK}
      action="merge"
      rows={going}
      title={t('title', { count, name })}
      body={t(alone ? 'body-archived' : 'body', { count, name })}
      confirm={t('confirm', { count })}
      confirmVariant="primary"
      showNote={showNote}
      ready={impact !== null && going.length > 0}
      fields={
        <>
          <BrandPickerField
            label={t('target')}
            help={t('help')}
            ids={target.id === '' ? [] : [target.id]}
            max={1}
            ordered={false}
            disabled={false}
            excludeIds={keepOne ? [] : rows.map((row) => row.id)}
            onChange={(ids, nameOf) => {
              const id = ids[0] ?? '';
              setTarget({ id, name: id === '' ? '' : nameOf(id) });
            }}
          />
          {tooMany ? <Banner tone="attention">{t('too-many', { max: BULK_MAX })}</Banner> : null}
          <MergeImpactBox state={state} onRetry={retry} />
        </>
      }
      extraBody={{ targetBrandId: target.id }}
      reasonText={reasonText}
      describeSkipped={(entry) => rows.find((row) => row.id === entry.id)?.name ?? null}
      onAnswer={(answer) => {
        answered.current = answer;
        return answer.counts.skipped === 0 && answer.counts.failed === 0;
      }}
      csrfToken={csrfToken}
      onClose={finish}
      onFinished={() => undefined}
    />
  );
}
