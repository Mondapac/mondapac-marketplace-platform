'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { languageLabel } from '../shared/intl.ts';
import type { TranslationLanguage, TranslationRow } from './types.ts';
import { markReviewed } from './writes.ts';

/**
 * Takes the flag "Needs human review" off the chosen texts: a person who knows the language read them
 * beside the English and the words stay. It shows the words, so that nobody marks them unread, and
 * it approves nothing: a text that waits for an approval still waits.
 */
export function ReviewedDialog({
  rows,
  language,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly rows: readonly TranslationRow[];
  readonly language: TranslationLanguage;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations('translations.reviewed');
  const errors = useTranslations('translations.error');
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Texts are marked in parts: some can be done when a later part fails.
  const [marked, setMarked] = useState(0);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const name = languageLabel(language, locale);

  const leave = marked > 0 ? onFinished : onClose;

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const outcome = await markReviewed(language.code, rows, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (outcome.problem !== null) {
      setMarked((before) => before + outcome.marked);
      setProblem(errors(outcome.problem));
      return;
    }
    if (outcome.marked > 0) toast.success(t('done', { count: outcome.marked }));
    if (outcome.skipped > 0) toast.info(t('skipped', { count: outcome.skipped }));
    onFinished();
  }

  return (
    <Dialog
      open
      title={t('title', { count: rows.length })}
      onClose={pending ? () => undefined : leave}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={leave} disabled={pending}>
            {t(rows.length === 0 ? 'close' : 'cancel')}
          </Button>
          {rows.length === 0 ? null : (
            <Button onClick={() => void run()} loading={pending}>
              {t('confirm')}
            </Button>
          )}
        </>
      }
    >
      {rows.length === 0 ? (
        <p>{t('none')}</p>
      ) : (
        <>
          <p>{t('body', { count: rows.length, language: name })}</p>
          <ul
            className="mt-3 flex max-h-64 list-disc flex-col gap-1 overflow-auto ps-5 focus-visible:-outline-offset-2!"
            tabIndex={0}
            aria-label={t('list-label')}
          >
            {rows.map((row) => (
              <li key={row.id} className="wrap-anywhere">
                <span dir="ltr" lang="en" className="block whitespace-pre-wrap">
                  {row.english}
                </span>
                <span dir="auto" lang={language.code} className="block whitespace-pre-wrap">
                  {row.text}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {problem === null ? null : (
        <div className="mt-3 flex flex-col gap-2">
          <Banner tone="critical">{problem}</Banner>
          {marked > 0 ? <p>{t('done', { count: marked })}</p> : null}
        </div>
      )}
    </Dialog>
  );
}
