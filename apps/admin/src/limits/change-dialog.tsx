'use client';

import { Banner, Button, Dialog, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { effectOf, limitReasonProblem, parseLimit, typedLimit } from './amounts.ts';
import { isOutdated } from './errors.ts';
import {
  LIMIT_REASON_MAX,
  LIMIT_REASON_MIN,
  LIMIT_WAIT_HOURS,
  type Limit,
  type LimitWords,
} from './types.ts';
import { useLimitCall } from './use-limit-call.ts';
import { useLimitText } from './use-limit-text.ts';

/**
 * Asks for another amount of one limit: the amount, what happens with it (at once, after the wait, or
 * after a second admin and the wait), the reason, then a two-step code that works for this very change
 * only. A refusal or a wrong code keeps what was typed.
 */
export function ChangeLimitDialog({
  limit,
  words,
  currency,
  path,
  actionKey,
  csrfToken,
  onClose,
  onReload,
  onDone,
}: {
  readonly limit: Limit;
  readonly words: LimitWords;
  readonly currency: string;
  readonly path: string;
  readonly actionKey: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the list again and leaves this dialog open; false when that failed. */
  readonly onReload: () => Promise<boolean>;
  /** The change was made: closes this dialog and reads the list again. */
  readonly onDone: () => void;
}) {
  const t = useTranslations('limits.change');
  const all = useTranslations('limits');
  const text = useLimitText(currency);
  const { send, pending, problem, refresh } = useLimitCall(csrfToken);
  const [typed, setTyped] = useState(() => typedLimit(limit.amount, limit.unit, currency));
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  const amount = parseLimit(typed, limit, currency);
  const wrongReason = limitReasonProblem(reason, LIMIT_REASON_MIN, LIMIT_REASON_MAX);
  const range = { min: text(limit.min, limit.unit), max: text(limit.max, limit.unit) };
  const effect = amount.ok ? effectOf(limit, amount.amount) : null;

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function confirm() {
    setTries((n) => n + 1);
    if (!amount.ok || effect === null || wrongReason !== null) return;
    const done = await send(
      path,
      {
        setting: limit.setting,
        amount: amount.amount,
        followsId: limit.followsId,
        reason: reason.trim(),
      },
      { actionKey, subject: `${limit.setting}:${amount.amount}:${limit.followsId ?? 'file'}` },
    );
    if (!done) return;
    onDone();
    toast.success(t(`done.${effect}`, { name: words.name }));
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title', { name: words.name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {all('close')}
          </Button>
          {isOutdated(problem) ? (
            <Button loading={pending} onClick={() => void refresh(onReload)}>
              {all('reload')}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void confirm()}>
              {effect === null ? t('continue') : t(`confirm.${effect}`)}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{all(`error.${problem}`)}</Banner>}
        <p className="m-0 text-fg-muted">{words.help}</p>
        <dl className="m-0">
          <dt className="text-sm text-fg-muted">{all('col.now')}</dt>
          <dd className="m-0 font-medium tabular-nums">
            <bdi>{text(limit.amount, limit.unit)}</bdi>
          </dd>
        </dl>
        <div>
          <TextField
            name="limitAmount"
            label={t(`field.${limit.unit}`, { currency })}
            help={t('range', range)}
            inputMode={limit.unit === 'money' || limit.unit === 'bps' ? 'decimal' : 'numeric'}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            required
            value={typed}
            error={tries > 0 && !amount.ok ? t(`amount.${amount.problem}`, range) : undefined}
            onChange={(event) => setTyped(event.target.value)}
          />
          <div aria-live="polite" data-testid="limit-effect">
            {effect === null ? null : (
              <div className="mt-4">
                <Banner tone={effect === 'at-once' ? 'info' : 'attention'}>
                  {t(`effect.${effect}`, { hours: LIMIT_WAIT_HOURS })}
                </Banner>
              </div>
            )}
          </div>
        </div>
        <TextAreaField
          label={all('reason')}
          help={all('reason-help')}
          rows={3}
          value={reason}
          required
          autoComplete="off"
          error={
            wrongReason === 'long' || (tries > 0 && wrongReason !== null)
              ? all(`reason-${wrongReason}`, { min: LIMIT_REASON_MIN, max: LIMIT_REASON_MAX })
              : undefined
          }
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{all('code-note')}</p>
      </div>
    </Dialog>
  );
}
