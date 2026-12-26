'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useGuardedCall } from '../step-up/step-up.tsx';
import { DraftMarks } from './draft-marks.tsx';
import type { RowStore } from './row-store.ts';
import { isPanelKind, type TranslationRow } from './types.ts';
import { approveRow } from './writes.ts';

/**
 * A second person approves sensitive texts (a claim word, a sensitive panel text), and a
 * person approves a text that AI wrote: one confirmation for the chosen rows. It shows the words of each text,
 * and the doubts of an AI draft, so that nobody approves them unread. Each row is written in turn; a row the API refuses (it is the approver's own text,
 * or it changed meanwhile) is counted and left as it was.
 */
export function ApproveDialog({
  rows,
  leftOut,
  language,
  languageName,
  store,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly rows: readonly TranslationRow[];
  /** Chosen rows that are read one by one, which only their own Actions menu approves. */
  readonly leftOut: number;
  readonly language: string;
  readonly languageName: string;
  readonly store: RowStore;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** `waiting`: approved once, and a second person has to approve them too. */
  readonly onFinished: (summary: { approved: number; refused: number; waiting: number }) => void;
}) {
  const t = useTranslations('translations.approve');
  const guardedCall = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState<number | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const isDraft = (row: TranslationRow) => ({ ...row, ...store.get(row.id) }).aiDraft !== null;
  const drafts = rows.filter(isDraft);
  const written = rows.filter((row) => !isDraft(row));
  const panels = written.filter((row) => isPanelKind(row.kind)).length;
  const buyers = written.length - panels;

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    let approved = 0;
    let failed = 0;
    let waiting = 0;
    for (const row of rows) {
      const outcome = await approveRow(language, row, csrfToken, guardedCall);
      // Such a text is always alone here ({@link isReadAlone}): the dialog stays as it was.
      if (outcome === 'cancelled') break;
      if (outcome.change !== null) store.set(row.id, outcome.change);
      if (!outcome.ok) failed += 1;
      else if (outcome.change.status === 'needs-approval') waiting += 1;
      else approved += 1;
    }
    inFlight.current = false;
    setPending(false);
    if (approved + failed + waiting === 0) return;
    if (failed === 0) {
      onFinished({ approved, refused: 0, waiting });
      return;
    }
    setRefused(failed);
    onFinished({ approved, refused: failed, waiting });
  }

  return (
    <Dialog
      open
      title={t('title', { count: rows.length })}
      onClose={pending ? () => undefined : onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {refused === null ? t('cancel') : t('close')}
          </Button>
          {refused === null ? (
            <Button onClick={() => void run()} disabled={pending || rows.length === 0}>
              {pending ? t('working') : t('confirm', { count: rows.length })}
            </Button>
          ) : null}
        </>
      }
    >
      {rows.length === 0 ? (
        leftOut > 0 ? null : (
          <p>{t('none')}</p>
        )
      ) : (
        <>
          {buyers > 0 ? <p>{t('body', { count: buyers, language: languageName })}</p> : null}
          {panels > 0 ? <p>{t('body-panel', { count: panels, language: languageName })}</p> : null}
          {drafts.length > 0 ? (
            <p>{t('body-ai', { count: drafts.length, language: languageName })}</p>
          ) : null}
          {rows.some((row) => (store.get(row.id) ?? row).newClaim) ? (
            <div className="mt-3">
              <Banner tone="attention">{t('new-claim')}</Banner>
            </div>
          ) : null}
          <ul className="mt-3 flex max-h-64 list-disc flex-col gap-1 overflow-auto ps-5">
            {rows.map((row) => {
              const current = { ...row, ...store.get(row.id) };
              return (
                <li key={row.id} className="wrap-anywhere">
                  <span dir="ltr" lang="en" className="block whitespace-pre-wrap">
                    {row.english}
                  </span>
                  <span dir="auto" lang={language} className="block whitespace-pre-wrap">
                    {current.text}
                  </span>
                  {current.aiDraft === null ? null : <DraftMarks marks={current.aiDraft} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {leftOut > 0 ? (
        <div className="mt-3">
          <Banner tone="attention">{t('left-out', { count: leftOut })}</Banner>
        </div>
      ) : null}
      {refused === null ? null : (
        <div className="mt-3">
          <Banner tone="attention">{t('refused', { count: refused })}</Banner>
        </div>
      )}
    </Dialog>
  );
}
