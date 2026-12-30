'use client';

import {
  Banner,
  Button,
  DataList,
  Dialog,
  FormSkeleton,
  LoadError,
  Select,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { TICKET_PATTERN } from '../account-deletion/types.ts';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { failedFields, isDefiniteRefusal, walletProblemOf } from './errors.ts';
import { decimalsOf, exampleAmount, formatMinor, isMore, parseAmount } from './money.ts';
import { MoneyField } from './money-field.tsx';
import { RequestWaits, WaitingRequestsLink } from './request-waits.tsx';
import {
  ACCOUNT_NUMBER,
  PROMOTION_TAKE_BACK_REASONS,
  TAKE_BACK_REASONS,
  type CreditSettlement,
  type TakeBackView,
} from './types.ts';

const FORM_ID = 'take-back-credit';

type Field = 'amount' | 'reason' | 'ticket';
type Wrong = Partial<Record<Field, string>>;
/** The fields of the API, by the name of their control. */
const FIELD_OF: Readonly<Record<string, Field>> = {
  amount: 'amount',
  reasonCode: 'reason',
  ticketRef: 'ticket',
};

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'refused'; readonly problem: string }
  | { readonly state: 'ready'; readonly credit: TakeBackView };

/** One credit to take from: one that an admin gave, or cashback or an invite reward. */
export interface CreditToTakeBack {
  /** The kind, as the API's path names it. */
  readonly credits: 'credit-requests' | 'promotion-credits';
  /** The request of the admin's credit, or the wallet entry of the promotion's. */
  readonly id: string;
  readonly currency: string;
  readonly customerAccountId: string;
  readonly customerName?: string | null;
  readonly customerEmail?: string | null;
}

/**
 * Takes back a wrong credit, up to what is left of that very credit. The dialog
 * is its own confirmation: whose credit, what was given, what is left, and that the record
 * stays. The figures are read when it opens and again when the API says they changed. Above the
 * limit of one admin the API keeps it as a request: the dialog then says that nothing moved yet.
 */
export function TakeBackDialog({
  row,
  csrfToken,
  zone,
  onClose,
  onTaken,
}: {
  readonly row: CreditToTakeBack;
  readonly csrfToken: string;
  /** The IANA zone the expiry of a request is shown in (ADR-0005). */
  readonly zone: string;
  /** `asked`: a request was filed, so the row's actions changed. */
  readonly onClose: (asked: boolean) => void;
  /** Taken back at once; the amount as shown. */
  readonly onTaken: (amount: string) => void;
}) {
  const t = useTranslations('wallet');
  const tl = useTranslations('wallet.list');
  const tr = useTranslations('route');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const { credits } = row;
  const reasons = credits === 'promotion-credits' ? PROMOTION_TAKE_BACK_REASONS : TAKE_BACK_REASONS;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [ticket, setTicket] = useState('');
  const [wrong, setWrong] = useState<Wrong>({});
  const [problem, setProblem] = useState<string | null>(null);
  // Counts the failed answers: each takes focus to its banner once, typing afterwards does not.
  const [alerts, setAlerts] = useState(0);
  const [pending, setPending] = useState(false);
  // Kept for a second admin: what the API answered.
  const [waiting, setWaiting] = useState<CreditSettlement | null>(null);
  const busy = useRef(false);
  // One key per request as sent: a retry after a lost answer keeps it, a changed request does not.
  const key = useRef<{ readonly of: string; readonly value: string } | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  const read = useCallback(async () => {
    // Both paths stand here in full, so the relay's path specs check each of them.
    const result =
      credits === 'promotion-credits'
        ? await callApi<TakeBackView>(
            'GET',
            `wallet/admin/promotion-credits/${encodeURIComponent(row.id)}/take-back`,
          )
        : await callApi<TakeBackView>(
            'GET',
            `wallet/admin/credit-requests/${encodeURIComponent(row.id)}/take-back`,
          );
    if (result.ok) setLoad({ state: 'ready', credit: result.body });
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (result.failure.status >= 400 && result.failure.status < 500) {
      setLoad({ state: 'refused', problem: walletProblemOf(result.failure, 'take-back') });
    } else setLoad({ state: 'failed' });
  }, [credits, row.id]);
  useEffect(() => {
    void read();
  }, [read]);
  useLayoutEffect(() => {
    if (alerts > 0) alertRef.current?.focus();
  }, [alerts]);

  const credit = load.state === 'ready' ? load.credit : null;
  const money = (minor: string) => formatMinor(minor, row.currency, locale);
  const stopped =
    credit === null
      ? null
      : decimalsOf(credit.currency) === null
        ? 'currency'
        : credit.requestWaits
          ? 'waits'
          : credit.left === '0'
            ? 'nothing'
            : null;
  const canTake = credit !== null && stopped === null && waiting === null;
  const parsed = parseAmount(amount, row.currency);
  const valid = credit !== null && parsed.ok && !isMore(parsed.minor, credit.left);
  // What this admin may take alone now. The API decides again when it is sent.
  const overLimit = valid && isMore(parsed.minor, credit.alone);

  function alertOf(next: string) {
    setProblem(next);
    setAlerts((count) => count + 1);
  }
  const amountProblem = (): string | undefined => {
    if (!parsed.ok) {
      return t(`take-back.amount-error.${parsed.problem}`, {
        example: exampleAmount(row.currency),
      });
    }
    return valid ? undefined : t('take-back.amount-error.left', { left: money(credit!.left) });
  };
  const right = (field: Field) => {
    const left = { ...wrong };
    delete left[field];
    setWrong(left);
    if (Object.keys(left).length === 0) setProblem((now) => (now === 'check' ? null : now));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !canTake) return;
    const ticketRef = ticket.trim();
    const badAmount = amountProblem();
    const bad: Wrong = {
      ...(badAmount === undefined ? {} : { amount: badAmount }),
      ...((reasons as readonly string[]).includes(reason)
        ? {}
        : { reason: t('credit.reason-error') }),
      ...(ticketRef === '' || (TICKET_PATTERN.test(ticketRef) && !ACCOUNT_NUMBER.test(ticketRef))
        ? {}
        : { ticket: t('settle.error.ticket') }),
    };
    setWrong(bad);
    if (Object.keys(bad).length > 0 || !parsed.ok) {
      alertOf('check');
      return;
    }
    setProblem(null);
    const request = {
      amount: parsed.minor,
      currency: row.currency,
      reasonCode: reason,
      ...(ticketRef === '' ? {} : { ticketRef }),
    };
    const signature = JSON.stringify(request);
    if (key.current?.of !== signature) {
      key.current = { of: signature, value: `take-back-${crypto.randomUUID()}` };
    }
    busy.current = true;
    setPending(true);
    const body = { ...request, idempotencyKey: key.current.value };
    const result =
      credits === 'promotion-credits'
        ? await guarded<CreditSettlement>(
            'POST',
            `wallet/admin/promotion-credits/${encodeURIComponent(row.id)}/take-back`,
            body,
            csrfToken,
          )
        : await guarded<CreditSettlement>(
            'POST',
            `wallet/admin/credit-requests/${encodeURIComponent(row.id)}/take-back`,
            body,
            csrfToken,
          );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      const { status } = result.body;
      if (status === 'pending') setWaiting(result.body);
      else if (status === 'rejected' || status === 'expired') {
        // The answer of an earlier press was lost, and that request came to nothing meanwhile. The
        // next one is a new request.
        key.current = null;
        alertOf(`request-was-${status}`);
        void read();
      } else onTaken(money(parsed.minor));
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (isDefiniteRefusal(result.failure)) key.current = null;
    const failed = failedFields(result.failure).flatMap((name) => FIELD_OF[name] ?? []);
    const words: Record<Field, string> = {
      amount: t('take-back.amount-error.format', { example: exampleAmount(row.currency) }),
      reason: t('credit.reason-error'),
      ticket: t('settle.error.ticket'),
    };
    setWrong(Object.fromEntries(failed.map((field) => [field, words[field]])));
    alertOf(failed.length > 0 ? 'check' : walletProblemOf(result.failure, 'take-back'));
    if (['wallet.balance-changed', 'wallet.settlement-pending'].includes(result.failure.code)) {
      void read();
    }
  }

  // The whole id when this admin may see neither name nor email: money is never moved on a part of it.
  const customer =
    row.customerName && row.customerEmail
      ? tl('customer-with-email', { name: row.customerName, email: row.customerEmail })
      : (row.customerName ??
        row.customerEmail ??
        tl('customer-by-id', { id: row.customerAccountId }));
  const confirm = !valid
    ? t('take-back.confirm-empty')
    : t(overLimit ? 'take-back.ask' : 'take-back.confirm', { amount: money(parsed.minor) });

  return (
    <Dialog
      open
      size="form"
      title={t(waiting === null ? 'take-back.title' : 'take-back.title-waits', { customer })}
      initialFocus={cancel}
      onClose={() => (pending ? undefined : onClose(waiting !== null))}
      actions={
        <>
          <Button
            ref={cancel}
            variant="secondary"
            disabled={pending}
            onClick={() => onClose(waiting !== null)}
          >
            {t(canTake || load.state === 'loading' ? 'cancel' : 'credit.close')}
          </Button>
          {canTake ? (
            <Button type="submit" form={FORM_ID} variant="destructive-solid" loading={pending}>
              {confirm}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* What the dialog shows below says "a request waits" itself. */}
        {problem === null || stopped === 'waits' ? null : (
          <div ref={alertRef} tabIndex={-1}>
            <Banner tone="critical">
              {problem === 'check' ? t('credit.check-fields') : t(`error.${problem}`)}
            </Banner>
          </div>
        )}
        {waiting !== null ? (
          <RequestWaits request={waiting} body={t('take-back.waits')} zone={zone} />
        ) : load.state === 'loading' ? (
          <FormSkeleton label={t('loading')} slowLabel={tr('slow')} sections={[{ fields: 3 }]} />
        ) : load.state === 'failed' ? (
          <LoadError
            className="flex flex-col items-start gap-3"
            message={t('load-failed')}
            retryLabel={t('retry')}
            onRetry={() => {
              setLoad({ state: 'loading' });
              void read();
            }}
          />
        ) : load.state === 'refused' ? (
          <Banner tone="attention">{t(`error.${load.problem}`)}</Banner>
        ) : stopped === 'currency' ? (
          <Banner tone="critical">{t('take-back.stopped.currency')}</Banner>
        ) : (
          <>
            {stopped !== null ? null : (
              <>
                <p>{t('take-back.body')}</p>
                <p className="text-sm text-fg-muted">{t('take-back.not-for-deletion')}</p>
              </>
            )}
            <DataList
              missing=""
              rows={[
                { label: t('take-back.given'), value: money(load.credit.amount) },
                ...(load.credit.takenBack === '0'
                  ? []
                  : [
                      {
                        label: t('take-back.taken-before'),
                        value: money(load.credit.takenBack),
                      },
                    ]),
                { label: t('take-back.left'), value: money(load.credit.left) },
              ]}
            />
            {stopped === null ? null : (
              <Banner tone={stopped === 'nothing' ? 'info' : 'attention'}>
                {t(`take-back.stopped.${stopped}`)}
                {stopped === 'waits' ? (
                  <>
                    {' '}
                    <WaitingRequestsLink />
                  </>
                ) : null}
              </Banner>
            )}
          </>
        )}
        {!canTake ? null : (
          <form
            id={FORM_ID}
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => void submit(event)}
          >
            <MoneyField
              name="amount"
              label={t('take-back.amount', { currency: row.currency })}
              help={t('take-back.amount-help', { left: money(credit.left) })}
              value={amount}
              disabled={pending}
              error={wrong.amount}
              onChange={(event) => {
                setAmount(event.target.value);
                right('amount');
              }}
            />
            {/* Next to the amount that causes it, where a phone shows both. Always there, so that a
                screen reader hears the text when it comes; a Banner would be a second live region. */}
            <div role="status" className="empty:sr-only">
              {overLimit ? (
                <p className="rounded-md border border-attention-bg bg-attention-bg px-4 py-3 text-sm text-attention-fg">
                  {t('take-back.over-limit')}
                </p>
              ) : null}
            </div>
            <Select
              name="reasonCode"
              label={t('credit.reason-label')}
              placeholder={t('credit.reason-placeholder')}
              value={reason}
              disabled={pending}
              error={wrong.reason}
              options={reasons.map((code) => ({
                value: code,
                label: t(`take-back.reason.${code}`),
              }))}
              onChange={(event) => {
                setReason(event.target.value);
                right('reason');
              }}
            />
            <TextField
              name="ticketRef"
              label={t('take-back.ticket')}
              help={t('take-back.ticket-help')}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              maxLength={64}
              value={ticket}
              disabled={pending}
              error={wrong.ticket}
              onChange={(event) => {
                setTicket(event.target.value);
                right('ticket');
              }}
            />
          </form>
        )}
      </div>
    </Dialog>
  );
}
