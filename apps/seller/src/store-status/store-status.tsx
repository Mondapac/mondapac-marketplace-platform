'use client';

import { Button, Menu, toast, useConfirm, type MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useNow } from '../orders/accept-countdown.tsx';
import { localOfInstant } from '../price/zone-time.ts';
import { ClosingDialog } from '../store-hours/closing/closing-dialog.tsx';
import { STATUS_END_PATH } from '../store-hours/closing/types.ts';
import { useHoursWords } from '../store-hours/wording.ts';
import { statusProblem } from './problems.ts';
import { ShortStatusDialog } from './short-status-dialog.tsx';
import { backAt, storeStatusNowOf, type StoreStatusNow } from './types.ts';
import { refreshStoreStatus, showStoreStatus, useStoreStatus } from './use-store-status.ts';
import { useStatusWords, type StatusTone } from './wording.ts';

const DOT: Record<StatusTone, string> = {
  success: 'bg-success-fg',
  attention: 'bg-attention-solid',
  critical: 'bg-critical-solid',
  neutral: 'bg-fg-muted',
};

interface StoreStatusProps {
  readonly sellerId: string;
  readonly csrfToken: string;
  /** Without the key the status is only shown. */
  readonly canManage: boolean;
  /** In the top bar: between a phone and a desktop only the word shows; the menu has the rest. */
  readonly topbar?: boolean;
  /** In a support visit (SEL-08): the reads do not count as use of the session. */
  readonly background?: boolean;
}

/**
 * The store's status on every page and on the Counter screen (ADR-0064, seller panel upgrade 1.5):
 * open, busy, paused or closed for days, and the menu that changes it. Drawn only while the
 * Market's switch of store hours is on.
 */
export function StoreStatus({
  sellerId,
  topbar = false,
  background = false,
  ...rest
}: StoreStatusProps) {
  const t = useTranslations('store-status');
  const { view, failed } = useStoreStatus(sellerId, background);
  if (view === null) {
    return failed ? (
      <Button variant="secondary" onClick={() => void refreshStoreStatus()}>
        {t('failed')}
      </Button>
    ) : (
      <span className="flex h-(--mp-size-control) items-center">
        <span className="sr-only">{t('loading')}</span>
        <span aria-hidden="true" className="h-5 w-32 rounded-full bg-muted" />
      </span>
    );
  }
  return view.enabled ? <Control view={view} topbar={topbar} {...rest} /> : null;
}

function Control({
  view,
  csrfToken,
  canManage,
  topbar,
}: Omit<StoreStatusProps, 'sellerId' | 'background'> & { readonly view: StoreStatusNow }) {
  const now = useNow();
  const words = useStatusWords(view.zone, now);
  const { t, when } = words;
  const closing = useTranslations('store-hours.closing');
  const hours = useHoursWords();
  const { ask, dialog } = useConfirm();
  const [open, setOpen] = useState<'busy' | 'paused' | 'closed' | null>(null);
  const [ending, setEnding] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const { status, shortStatus, closedDays } = view;
  const { tone, word, extra, detail } = words.line(view);
  const line = [extra === undefined ? word : `${word} ${extra}`, detail]
    .filter(Boolean)
    .join(' · ');
  const text = (
    <span className="flex min-w-0 items-center gap-2 text-start">
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${DOT[tone]}`} />
      <span className="min-w-0 truncate">
        <span className="font-medium">
          {word}
          {/* No room beside End now on a phone or the page's name on a tablet; the menu says it. */}
          {extra === undefined ? null : (
            <span className={topbar ? 'max-lg:hidden' : undefined}> {extra}</span>
          )}
        </span>
        {detail === null ? null : (
          <span className={topbar ? 'md:max-lg:hidden' : undefined}> · {detail}</span>
        )}
      </span>
    </span>
  );
  if (!canManage) {
    return (
      <p className="flex min-h-(--mp-size-control) min-w-0 items-center text-sm">
        <span className="sr-only">{t('label', { line })}</span>
        <span aria-hidden="true" className="min-w-0">
          {text}
        </span>
      </p>
    );
  }

  const today = localOfInstant(new Date(now).toISOString(), view.zone).slice(0, 10);
  const closedNow = status === 'closed';
  const range =
    closedDays === null
      ? ''
      : hours.range({ first: closedDays.firstDate, last: closedDays.lastDate });

  async function end(id: string, done: string) {
    if (ending) return;
    setEnding(true);
    const answer = await callApi<unknown>('POST', STATUS_END_PATH, { id }, csrfToken);
    setEnding(false);
    if (answer.ok) {
      const next = storeStatusNowOf(answer.body);
      if (next === null) void refreshStoreStatus();
      else showStoreStatus(next);
      toast.success(done);
      // End now goes with the pause it ended: the status takes the focus.
      box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    toast.error(t(`error.${statusProblem(answer.failure)}`));
    void refreshStoreStatus();
  }
  function askToEndClosing(id: string, at: 'now' | 'planned') {
    ask({
      title: closing(`end.title-${at}`),
      body: closing(`end.body-${at}`, { range }),
      confirmLabel: closing(`end-${at}`),
      cancelLabel: closing('end.keep'),
      onConfirm: () => void end(id, closing(`ended-${at}`)),
    });
  }
  function takeOrders() {
    if (closedNow && closedDays !== null) askToEndClosing(closedDays.id, 'now');
    else if (shortStatus !== null) void end(shortStatus.id, t('done.open'));
  }

  const openHelp = (): string => {
    if (closedNow || shortStatus !== null) return t('menu.open-help');
    if (detail === null) return t('menu.open-always');
    const next = view.openTimes[0]!;
    return view.openNow
      ? t('menu.open-until', { time: words.time(Date.parse(next.end)) })
      : t('menu.opens', { time: when(Date.parse(next.start)) });
  };
  const pausedHelp = (): string => {
    if (shortStatus?.kind !== 'paused') return t('menu.paused-help');
    const back = backAt(view.openTimes, Date.parse(shortStatus.until));
    return t('menu.paused-now', {
      text:
        back === null
          ? t('buyers.closed')
          : t(words.daysAhead(back) <= 0 ? 'buyers.back-today' : 'buyers.back', {
              when: when(back),
            }),
    });
  };
  const blocked = closedNow ? { disabled: true, reason: t('menu.blocked') } : {};
  const items: MenuItem[] = [
    {
      id: 'open',
      label: t('menu.open'),
      help: openHelp(),
      checked: !closedNow && shortStatus === null,
      onSelect: takeOrders,
    },
    {
      id: 'busy',
      label: t('menu.busy'),
      help:
        shortStatus?.kind === 'busy'
          ? t('menu.busy-now', {
              time: when(Date.parse(shortStatus.until)),
              minutes: shortStatus.extraMinutes ?? 0,
            })
          : t('menu.busy-help'),
      checked: !closedNow && shortStatus?.kind === 'busy',
      onSelect: () => setOpen('busy'),
      ...blocked,
    },
    {
      id: 'paused',
      label: t('menu.paused'),
      help: pausedHelp(),
      checked: !closedNow && shortStatus?.kind === 'paused',
      onSelect: () => setOpen('paused'),
      ...blocked,
    },
    {
      id: 'closed',
      label: t('menu.closed'),
      help:
        closedDays === null
          ? t('menu.closed-help')
          : t(closedNow ? 'menu.closed-now' : 'menu.closed-planned', { range }),
      checked: closedNow,
      onSelect: () => setOpen('closed'),
    },
    ...(closedDays !== null && !closedNow
      ? [
          {
            id: 'cancel-planned',
            label: t('menu.cancel-planned'),
            onSelect: () => askToEndClosing(closedDays.id, 'planned'),
          },
        ]
      : []),
  ];

  let shown: ReactNode = null;
  if (open === 'closed') {
    shown = (
      <ClosingDialog
        closing={closedDays}
        today={today}
        zone={view.zone}
        limits={view.limits}
        csrfToken={csrfToken}
        onClose={() => setOpen(null)}
        onClosed={() => {
          setOpen(null);
          toast.success(closing('done'));
          void refreshStoreStatus();
        }}
      />
    );
  } else if (open !== null) {
    shown = (
      <ShortStatusDialog
        kind={open}
        view={view}
        csrfToken={csrfToken}
        onClose={() => setOpen(null)}
        onDone={(next) => {
          setOpen(null);
          showStoreStatus(next);
          toast.success(t(`done.${open}`));
        }}
      />
    );
  }

  return (
    <div
      ref={box}
      className={
        // On the Counter screen End now stands in the row of the screen's own buttons; on a phone
        // the menu alone ends it, so that the first order stays in sight.
        topbar ? 'flex min-w-0 items-center justify-between gap-2' : 'contents'
      }
    >
      <Menu
        label={t('label', { line })}
        text={text}
        width="wide"
        align={topbar ? 'start' : 'end'}
        items={items}
      />
      {shortStatus !== null && !closedNow ? (
        <span className={topbar ? 'shrink-0 md:hidden' : 'shrink-0 max-sm:hidden'}>
          <Button variant="secondary" loading={ending} onClick={takeOrders}>
            {t('end-now')}
          </Button>
        </span>
      ) : null}
      {shown}
      {dialog}
    </div>
  );
}
