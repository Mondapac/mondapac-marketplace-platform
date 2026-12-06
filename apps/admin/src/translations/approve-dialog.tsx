'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { RowStore } from './row-store.ts';
import type { TranslationRow } from './types.ts';
import { approveRow } from './writes.ts';

/**
 * A second person approves sensitive texts (a claim word, a legal page): one confirmation for the
 * chosen rows. Each row is written in turn; a row the API refuses (it is the approver's own text,
 * or it changed meanwhile) is counted and left as it was.
 */
export function ApproveDialog({
  rows,
  language,
  languageName,
  store,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly rows: readonly TranslationRow[];
  readonly language: string;
  readonly languageName: string;
  readonly store: RowStore;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: (summary: { approved: number; refused: number }) => void;
}) {
  const t = useTranslations('translations.approve');
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState<number | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement | null>(null);

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    let approved = 0;
    let failed = 0;
    for (const row of rows) {
      const outcome = await approveRow(language, row, csrfToken);
      if (outcome.change !== null) store.set(row.id, outcome.change);
      if (outcome.ok) approved += 1;
      else failed += 1;
    }
    inFlight.current = false;
    setPending(false);
    if (failed === 0) {
      onFinished({ approved, refused: 0 });
      return;
    }
    setRefused(failed);
    onFinished({ approved, refused: failed });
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
        <p>{t('none')}</p>
      ) : (
        <>
          <p>{t('body', { count: rows.length, language: languageName })}</p>
          <ul className="mt-3 flex max-h-64 list-disc flex-col gap-1 overflow-auto ps-5">
            {rows.map((row) => (
              <li key={row.id} className="wrap-anywhere">
                <span dir="ltr" lang="en">
                  {row.english}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {refused === null ? null : (
        <div className="mt-3">
          <Banner tone="attention">{t('refused', { count: refused })}</Banner>
        </div>
      )}
    </Dialog>
  );
}
