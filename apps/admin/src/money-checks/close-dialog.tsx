'use client';

import { Banner, Button, Dialog, Select } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { formatMinor } from '../wallet/money.ts';
import { CLOSE_REASONS, type CloseReason, type DifferenceRow } from './types.ts';
import { useDifferenceText } from './use-difference-text.ts';

const HELP_ID = 'money-difference-close-help';

/**
 * Closes one difference with a reason of a closed list. It says that the cause is known; no book
 * changes and no payout hold is released. The code is not asked for here: saving goes through the
 * guarded call, so the shared step-up dialog asks for it, and a cancelled code leaves this dialog
 * as it was.
 */
export function CloseDialog({
  difference,
  csrfToken,
  onClose,
  onClosed,
  onStale,
}: {
  readonly difference: DifferenceRow | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onClosed: () => void;
  /** It is no longer open: the page reads it again; the dialog stays with its message. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('money-checks.close');
  const text = useDifferenceText();
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [reason, setReason] = useState<CloseReason | ''>('');
  const [problem, setProblem] = useState<'not-open' | 'not-found' | 'unknown' | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const id = difference?.differenceId ?? null;

  // Every opening starts clean.
  useEffect(() => {
    if (id === null) return;
    setReason('');
    setProblem(null);
  }, [id]);

  // The amount and the seller, so that the right row is closed from the list.
  const about = [
    difference?.amount
      ? formatMinor(difference.amount.amountMinor, difference.amount.currency, locale)
      : null,
    difference?.seller?.storeName ?? null,
  ].filter((part) => part !== null);

  // Closed or cleared meanwhile, or not there any more: asking again cannot work.
  const over = problem === 'not-open' || problem === 'not-found';

  async function save() {
    if (id === null || reason === '' || busy.current) return;
    setProblem(null);
    busy.current = true;
    setPending(true);
    const result = await guarded(
      'POST',
      `commission-payouts/admin/money-checks/differences/${encodeURIComponent(id)}/close`,
      { reason },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onClosed();
      return;
    }
    if (isStepUpCancelled(result)) return;
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (code === 'commission-payouts.money-difference.not-open' || status === 404) {
      setProblem(status === 404 ? 'not-found' : 'not-open');
      onStale();
      return;
    }
    setProblem('unknown');
  }

  return (
    <Dialog
      open={difference !== null}
      title={t('title')}
      onClose={() => {
        if (!busy.current) onClose();
      }}
      actionsNote={reason === '' && !over ? <p id={HELP_ID}>{t('help')}</p> : undefined}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t(over ? 'done-button' : 'cancel')}
          </Button>
          {over ? null : (
            <Button
              disabled={reason === ''}
              aria-describedby={reason === '' ? HELP_ID : undefined}
              loading={pending}
              onClick={() => void save()}
            >
              {t('submit')}
            </Button>
          )}
        </>
      }
    >
      {difference === null ? null : (
        <div className="flex flex-col gap-4">
          <p className="[overflow-wrap:anywhere]">
            <span className="font-medium">{text.kind(difference.kind)}</span>
            <br />
            {text.check(difference.check)}, {text.subject(difference)}
            {about.length === 0 ? null : (
              <>
                <br />
                <bdi>{about.join(', ')}</bdi>
              </>
            )}
          </p>
          {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
          {over ? null : (
            <>
              <Select
                label={t('reason-label')}
                name="reason"
                value={reason}
                disabled={pending}
                // The first option says what to do and cannot be picked again once left.
                options={[
                  { value: '', label: t('placeholder'), disabled: true },
                  ...CLOSE_REASONS.map((code) => ({ value: code, label: t(`reason.${code}`) })),
                ]}
                onChange={(event) => setReason(event.target.value as CloseReason | '')}
              />
              <Banner tone="info">
                {t('effect')} {t('final')}
              </Banner>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
