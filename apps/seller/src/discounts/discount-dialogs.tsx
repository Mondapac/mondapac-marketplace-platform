'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useDiscountCommand, type DiscountProblem } from './discount-commands.ts';
import { canPause, type DiscountTarget } from './types.ts';

/** Pause or Resume one discount, after saying which one and what happens to carts. */
export function DiscountConfirmDialog({
  kind,
  discount,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly kind: 'pause' | 'resume';
  readonly discount: DiscountTarget;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  /** The discount changed meanwhile: it is read again once the dialog closes. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('discounts.dialog');
  const command = useDiscountCommand(csrfToken);
  const [problem, setProblem] = useState<DiscountProblem | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem === 'changed';

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function confirm() {
    const answer = await command.run(discount.id, kind);
    if (answer === null) onDone();
    else if (answer !== 'busy') setProblem(answer);
  }

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t(`${kind}.title`, { name: discount.name })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={command.pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              variant={kind === 'pause' ? 'destructive-solid' : 'primary'}
              loading={command.pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`${kind}.body`)}</p>
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}

const SHOWN_NAMES = 10;

/**
 * Pause the ticked discounts, one request after the other (each is checked and audited on its
 * own). The dialog names those it pauses, counts those it leaves out, and afterwards names the
 * ones that could not be paused; those stay as they were.
 */
export function DiscountBulkPauseDialog({
  discounts,
  elsewhere,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly discounts: readonly DiscountTarget[];
  /** How many are ticked on other pages of the list: they are not paused here. */
  readonly elsewhere: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations('discounts.bulk-dialog');
  const command = useDiscountCommand(csrfToken);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    readonly done: number;
    readonly failed: readonly string[];
  } | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const chosen = discounts.filter((discount) => canPause(discount.status));
  const left = discounts.length - chosen.length;

  async function run() {
    if (running) return;
    setRunning(true);
    let done = 0;
    const failed: string[] = [];
    for (const discount of chosen) {
      const answer = await command.run(discount.id, 'pause');
      if (answer === null) done += 1;
      else failed.push(discount.name);
    }
    setRunning(false);
    setResult({ done, failed });
    onFinished();
  }

  const names = (list: readonly string[]) => (
    <>
      <ul className="list-disc ps-5 text-sm">
        {list.slice(0, SHOWN_NAMES).map((name, index) => (
          <li key={index} className="break-words">
            <bdi>{name}</bdi>
          </li>
        ))}
      </ul>
      {list.length > SHOWN_NAMES ? (
        <p className="text-sm text-fg-muted">{t('more', { count: list.length - SHOWN_NAMES })}</p>
      ) : null}
    </>
  );

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t('title', { count: chosen.length })}
      onClose={() => (running ? undefined : onClose())}
      actions={
        result !== null || chosen.length === 0 ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={running} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="destructive-solid" loading={running} onClick={() => void run()}>
              {t('action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {result !== null ? (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : names(result.failed)}
          </>
        ) : chosen.length === 0 ? (
          <Banner tone="info">{t('none')}</Banner>
        ) : (
          <>
            <p>{t('body', { count: chosen.length })}</p>
            {names(chosen.map((discount) => discount.name))}
            {left === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('left-out', { count: left })}</p>
            )}
            {elsewhere === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('other-pages', { count: elsewhere })}</p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
