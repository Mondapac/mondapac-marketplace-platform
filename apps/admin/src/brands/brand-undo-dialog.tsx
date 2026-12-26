'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef } from 'react';
import { dayInZone } from '../shared/format.ts';
import { undoPath, useUndoneText } from './brand-undo.ts';
import { brandPath, type BrandMerge, type UndoAnswer } from './types.ts';
import { useBrandCall } from './use-brand-call.ts';

/** «9 of 11 products can come back. 2 were published again since and stay with X.» */
export function useReturnableText() {
  const t = useTranslations('brands.undo');
  return (merge: BrandMerge): string => {
    const counts = merge.here?.returnable ?? null;
    if (counts === null) return t('returnable-unknown', { target: merge.target.name });
    if (counts.total === 0) return t('returnable-none');
    const kept = counts.total - counts.back;
    return [
      t('returnable', { back: counts.back, total: counts.total }),
      ...(kept > 0 ? [t('returnable-kept', { kept, target: merge.target.name })] : []),
    ].join(' ');
  };
}

/**
 * The confirmation of «Undo merge…» from the brand page (header, Status card, History): which brand
 * comes back, how many of its products can, and until when. A refusal says why; the one that a
 * later merge must be undone first links to the brand whose page does that.
 */
export function BrandUndoDialog({
  merge,
  csrfToken,
  zone,
  onClose,
  onDone,
}: {
  readonly merge: BrandMerge;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onClose: () => void;
  /** The merge is undone, or the page must read the brand again. */
  readonly onDone: () => void;
}) {
  const t = useTranslations('brands.undo');
  const tr = useTranslations();
  const locale = useLocale();
  const call = useBrandCall(csrfToken);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnable = useReturnableText();
  const undoneText = useUndoneText();
  const { problem } = call;

  async function confirm() {
    const answer = await call.run<UndoAnswer>('POST', undoPath(merge.mergeId), {});
    if (!answer.ok) return;
    toast.success(undoneText(answer.body));
    onDone();
  }

  return (
    <Dialog
      open
      title={t('title', { source: merge.source.name, target: merge.target.name })}
      onClose={() => {
        if (!call.pending) onClose();
      }}
      initialFocus={cancelRef}
      actions={
        <>
          <Button ref={cancelRef} variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onDone}>{tr('brands.page.reload')}</Button>
          ) : (
            <Button loading={call.pending} disabled={call.pending} onClick={() => void confirm()}>
              {t('yes')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null ? null : (
          <Banner tone="critical">
            <p className="m-0">{tr(problem.key)}</p>
            {problem.others.map((other) => (
              <p key={other.id} className="m-0 mt-1">
                <a className="text-link underline" href={brandPath(other.id)}>
                  <bdi>{other.name}</bdi>
                </a>
              </p>
            ))}
            {problem.laterBrandId === null ? null : (
              <p className="m-0 mt-1">
                <a className="text-link underline" href={brandPath(problem.laterBrandId)}>
                  {t('open-later')}
                </a>
              </p>
            )}
          </Banner>
        )}
        <p className="m-0">
          {t(merge.sourcePriorStatus === 'archived' ? 'body-archived' : 'body', {
            source: merge.source.name,
          })}
        </p>
        <p className="m-0">{returnable(merge)}</p>
        {merge.here === null ? null : (
          <p className="m-0 text-sm text-fg-muted">
            {t('until', { date: dayInZone(merge.here.undoUntil, locale, zone) })}
          </p>
        )}
      </div>
    </Dialog>
  );
}
