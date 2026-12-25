'use client';

import { Button, CheckboxRow, Dialog, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { formatInZone } from '../../price/zone-time.ts';
import { addDays, daysBetween, isDate } from '../hours.ts';
import type { StoreHoursView } from '../types.ts';
import { closingField, closingProblem, type ClosingField } from './problems.ts';
import {
  CLOSING_PATH,
  CLOSING_PREVIEW_PATH,
  closingPreviewOf,
  MESSAGE_MAX,
  storeStatusOf,
  type ClosingPreview,
  type OpenOrder,
  type StoreClosing,
} from './types.ts';

/** A date being typed changes several times; the orders are asked for when it rests. */
const REST_MS = 300;

/** A refusal, at the field it is about or (null) below the form. */
interface Problem {
  readonly code: string;
  readonly field: ClosingField | null;
}
const UNAVAILABLE: Problem = { code: 'unavailable', field: null };
/** Problems of reading the orders that another try may solve. */
const RETRY: readonly string[] = ['unavailable', 'throttled'];

/**
 * Closes the store for some days: the dates, a line for buyers, and the open orders of those days,
 * which the member takes on before Close works. The API checks that the list is still the same.
 */
export function ClosingDialog({
  closing,
  today,
  zone,
  limits,
  csrfToken,
  onClosed,
  onClose,
}: {
  /** The closing being changed; null: a new one. */
  readonly closing: StoreClosing | null;
  readonly today: string;
  readonly zone: string;
  readonly limits: StoreHoursView['limits'];
  readonly csrfToken: string;
  readonly onClosed: (closing: StoreClosing | null) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('store-hours.closing');
  const cancel = useTranslations('store-hours');
  const [first, setFirst] = useState(closing?.firstDate ?? today);
  const [last, setLast] = useState(closing?.lastDate ?? '');
  const [message, setMessage] = useState(closing?.message ?? '');
  const [preview, setPreview] = useState<ClosingPreview | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  /** Counts the lists asked for again: the orders changed, or the list could not be read. */
  const [round, setRound] = useState(0);
  const orders = useRef<HTMLDivElement>(null);
  const running = closing !== null && closing.firstDate <= today;
  const furthest = addDays(today, limits.daysAheadMax);

  const complete = isDate(first) && isDate(last);
  const days = complete ? daysBetween(first, last) : 0;
  const firstError =
    isDate(first) && !running && first < today ? 'past' : first > furthest ? 'too-far' : undefined;
  const lastError =
    !complete || firstError !== undefined
      ? undefined
      : days < 1
        ? 'before-first'
        : last < today
          ? 'past'
          : last > furthest
            ? 'too-far'
            : days > limits.closedDaysMax
              ? 'closed-too-long'
              : undefined;
  const ready = complete && firstError === undefined && lastError === undefined;
  /** What to say at one field: the dialog's own check first, then what the API refused. */
  const errorAt = (field: ClosingField, own?: string) => {
    const code = own ?? (problem?.field === field ? problem.code : undefined);
    return code === undefined ? undefined : t(`error.${code}`, { max: limits.closedDaysMax });
  };
  const refuse = (failure: ApiFailure) =>
    setProblem({ code: closingProblem(failure), field: closingField(failure) });

  useEffect(() => {
    setPreview(null);
    setAgreed(false);
    if (!ready) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      void callApi<unknown>(
        'POST',
        CLOSING_PREVIEW_PATH,
        { firstDate: first, lastDate: last },
        csrfToken,
        stop.signal,
      ).then((answer) => {
        if (stop.signal.aborted) return;
        if (answer.ok) {
          const found = closingPreviewOf(answer.body);
          if (found === null) setProblem(UNAVAILABLE);
          else setPreview(found);
        } else if (answer.failure.status === 401) window.location.assign('/session-ended');
        else refuse(answer.failure);
      });
    }, REST_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [first, last, ready, csrfToken, round]);

  const hasOrders = preview !== null && (preview.total > 0 || preview.more);
  const mayClose = preview !== null && (!hasOrders || agreed) && !saving;

  async function close() {
    if (preview === null || !mayClose) return;
    setSaving(true);
    setProblem(null);
    const answer = await callApi<unknown>(
      'POST',
      CLOSING_PATH,
      {
        firstDate: first,
        lastDate: last,
        message: message.trim() === '' ? null : message.trim(),
        confirmation: preview.confirmation,
      },
      csrfToken,
    );
    setSaving(false);
    if (answer.ok) {
      const status = storeStatusOf(answer.body);
      if (status === null) setProblem(UNAVAILABLE);
      else onClosed(status.closedDays);
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    refuse(answer.failure);
    if (closingProblem(answer.failure) === 'orders-changed') setRound((n) => n + 1);
  }

  /** The button goes away with the problem, so the place of the list takes the focus. */
  function retry() {
    setProblem(null);
    setRound((n) => n + 1);
    orders.current?.focus();
  }

  const setDate = (set: (date: string) => void) => (date: string) => {
    setProblem(null);
    set(date);
  };

  return (
    <Dialog
      open
      size="form"
      title={t('dialog.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {cancel('cancel')}
          </Button>
          <Button disabled={!mayClose} loading={saving} onClick={() => void close()}>
            {t('dialog.confirm', { count: Math.max(0, days) })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            type="date"
            label={t('dialog.first')}
            help={running ? t('dialog.first-fixed') : undefined}
            readOnly={running}
            value={first}
            min={running ? undefined : today}
            max={furthest}
            error={errorAt('firstDate', firstError)}
            announceError
            onChange={(event) => setDate(setFirst)(event.target.value)}
          />
          <TextField
            type="date"
            label={t('dialog.last')}
            help={t('dialog.last-help', { max: limits.closedDaysMax })}
            value={last}
            min={first === '' || first < today ? today : first}
            max={furthest}
            error={errorAt('lastDate', lastError)}
            announceError
            onChange={(event) => setDate(setLast)(event.target.value)}
          />
        </div>
        <TextField
          label={t('dialog.message')}
          optionalLabel={t('dialog.optional')}
          help={t('dialog.message-help')}
          maxLength={MESSAGE_MAX}
          value={message}
          error={errorAt('message')}
          announceError
          onChange={(event) => {
            if (problem?.field === 'message') setProblem(null);
            setMessage(event.target.value);
          }}
        />
        <div
          ref={orders}
          tabIndex={-1}
          aria-live="polite"
          className="flex flex-col gap-3 text-sm focus:outline-none"
        >
          {preview === null ? (
            problem === null && firstError === undefined && lastError === undefined ? (
              <p className="text-fg-muted">{t(ready ? 'dialog.checking' : 'dialog.check')}</p>
            ) : null
          ) : hasOrders ? (
            <Orders preview={preview} zone={zone} />
          ) : (
            <p className="text-fg-muted">{t('dialog.no-orders')}</p>
          )}
        </div>
        {hasOrders ? (
          <CheckboxRow
            touch
            label={t('dialog.agree')}
            checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)}
          />
        ) : null}
        {problem === null || problem.field !== null ? null : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <p role="alert" className="text-critical-fg">
              {preview === null && problem.code === 'unavailable'
                ? t('dialog.unread')
                : t(`error.${problem.code}`, { max: limits.closedDaysMax })}
            </p>
            {preview === null && RETRY.includes(problem.code) ? (
              <Button variant="secondary" onClick={retry}>
                {t('dialog.retry')}
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  );
}

const stepOf = ({ accepted, ready }: OpenOrder) =>
  ready ? 'ready' : accepted ? 'prepare' : 'accept';

function Orders({ preview, zone }: { readonly preview: ClosingPreview; readonly zone: string }) {
  const t = useTranslations('store-hours.closing.dialog');
  const method = useTranslations('orders.method');
  const locale = useLocale();
  const { orders, total, more } = preview;
  return (
    <div className="rounded-md border border-line">
      <div className="border-b border-line-row px-4 py-3">
        <p className="font-medium text-fg">
          {more ? t('many', { count: orders.length }) : t('orders', { count: total })}
        </p>
        <p className="text-fg-muted">{t('orders-help')}</p>
      </div>
      <ul tabIndex={0} aria-label={t('orders-list')} className="max-h-60 overflow-y-auto">
        {orders.map((order) => (
          <li
            key={order.reference}
            className="flex flex-wrap justify-between gap-x-4 border-b border-line-row px-4 py-2 last:border-b-0"
          >
            <span className="min-w-0">
              <span className="font-medium text-fg">{order.reference}</span>
              <span className="block text-fg-muted">
                {[
                  method(order.deliveryMethod),
                  order.deliveryWindow === null
                    ? null
                    : formatInZone(order.deliveryWindow.start, zone, locale),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="text-fg-secondary">{t(stepOf(order))}</span>
          </li>
        ))}
        {!more && total > orders.length ? (
          <li className="px-4 py-2 text-fg-muted">{t('rest', { count: total - orders.length })}</li>
        ) : null}
      </ul>
    </div>
  );
}
