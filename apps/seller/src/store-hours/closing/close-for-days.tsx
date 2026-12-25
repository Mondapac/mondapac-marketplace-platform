'use client';

import { Badge, Button, SettingsSection, toast, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { StoreHoursView } from '../types.ts';
import { useHoursWords } from '../wording.ts';
import { ClosingDialog } from './closing-dialog.tsx';
import { closingProblem } from './problems.ts';
import { STATUS_END_PATH, storeStatusOf, type StoreClosing } from './types.ts';

/** The card's place on the page, for the link of "Turn on at least one day". */
export const CLOSED_FOR_DAYS_ID = 'closed-for-days';

/**
 * Closed for days: planned or in force. Unlike the hours it is not part of the page's draft: its
 * dialog closes the store at once, after the member has seen the orders of those days.
 */
export function CloseForDays({
  closing,
  readable,
  today,
  zone,
  limits,
  canClose,
  csrfToken,
  onChange,
}: {
  readonly closing: StoreClosing | null;
  /** False when the store's status could not be read: nothing is claimed or offered then. */
  readonly readable: boolean;
  readonly today: string;
  readonly zone: string;
  readonly limits: StoreHoursView['limits'];
  readonly canClose: boolean;
  readonly csrfToken: string;
  readonly onChange: (closing: StoreClosing | null) => void;
}) {
  const t = useTranslations('store-hours.closing');
  const words = useHoursWords();
  const { ask, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const ended = useRef(false);
  // The button that ended the closing is gone with it: Close for days takes the focus.
  useEffect(() => {
    if (!ended.current || closing !== null) return;
    ended.current = false;
    card.current?.querySelector<HTMLElement>('[data-close-for-days]')?.focus();
  }, [closing]);
  const when = closing !== null && closing.firstDate <= today ? 'now' : 'planned';
  const range =
    closing === null ? '' : words.range({ first: closing.firstDate, last: closing.lastDate });

  async function end(id: string) {
    setBusy(true);
    setProblem(null);
    const answer = await callApi<unknown>('POST', STATUS_END_PATH, { id }, csrfToken);
    setBusy(false);
    if (!answer.ok) {
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else setProblem(closingProblem(answer.failure));
      return;
    }
    ended.current = true;
    onChange(storeStatusOf(answer.body)?.closedDays ?? null);
    toast.success(t(`ended-${when}`));
  }

  return (
    <div ref={card} id={CLOSED_FOR_DAYS_ID} className="scroll-mt-20">
      <SettingsSection title={t('title')} description={t('help')}>
        <div className="flex flex-col gap-3 px-5 py-4 text-sm">
          {!readable ? (
            <p className="text-fg-muted">{t('unreadable')}</p>
          ) : closing === null ? (
            <p className="text-fg-muted">{t('none')}</p>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
                {range}
                <Badge tone={when === 'now' ? 'attention' : 'info'}>{t(when)}</Badge>
              </p>
              {closing.message === null ? null : (
                <p className="break-words text-fg-secondary">
                  {t('message', { message: closing.message })}
                </p>
              )}
            </div>
          )}
          {problem === null ? null : (
            <p role="alert" className="text-critical-fg">
              {t(`error.${problem}`, { max: limits.closedDaysMax })}
            </p>
          )}
          {readable && canClose ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" data-close-for-days onClick={() => setOpen(true)}>
                {t(closing === null ? 'open' : 'change')}
              </Button>
              {closing === null ? null : (
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() =>
                    ask({
                      title: t(`end.title-${when}`),
                      body: t(`end.body-${when}`, { range }),
                      confirmLabel: t(`end-${when}`),
                      cancelLabel: t('end.keep'),
                      onConfirm: () => void end(closing.id),
                    })
                  }
                >
                  {t(`end-${when}`)}
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {dialog}
        {open ? (
          <ClosingDialog
            closing={closing}
            today={today}
            zone={zone}
            limits={limits}
            csrfToken={csrfToken}
            onClose={() => setOpen(false)}
            onClosed={(next) => {
              setProblem(null);
              onChange(next);
              setOpen(false);
              toast.success(t('done'));
            }}
          />
        ) : null}
      </SettingsSection>
    </div>
  );
}
