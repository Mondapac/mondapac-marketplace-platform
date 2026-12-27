'use client';

import {
  Banner,
  Button,
  CheckboxRow,
  DataList,
  Dialog,
  FormSkeleton,
  LoadError,
  RadioGroup,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { TICKET_PATTERN } from '../account-deletion/types.ts';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { failedFields, isDefiniteRefusal, walletProblemOf } from './errors.ts';
import { decimalsOf, formatMinor } from './money.ts';
import {
  REFUND_OUTCOMES,
  SETTLEMENTS_HREF,
  type CreditSettlement,
  type CustomerWallet,
  type RefundOutcome,
} from './types.ts';

const FORM_ID = 'settle-credit';
const PAYMENT_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._#/-]{2,63}$/;
/** As the API: a number this long may be a card or a bank account. */
const ACCOUNT_NUMBER = /([0-9][._#/-]*){12}/;

const isTicket = (text: string) => TICKET_PATTERN.test(text) && !ACCOUNT_NUMBER.test(text);
const isPaymentReference = (text: string) =>
  PAYMENT_REFERENCE.test(text) && /[A-Za-z]/.test(text) && !ACCOUNT_NUMBER.test(text);

type Field = 'outcome' | 'reference' | 'ticket';
/** The fields of the API, by the name of their control. */
const FIELD_OF: Readonly<Record<string, Field>> = {
  refundOutcome: 'outcome',
  paymentReference: 'reference',
  ticketRef: 'ticket',
};

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'refused'; readonly problem: string }
  | { readonly state: 'ready'; readonly wallet: CustomerWallet };

/**
 * Settles all the store credit a customer has left, so that it does not stop the deletion of the
 * account. Final: the dialog is its own confirmation (what goes, that it cannot be undone, the
 * customer's agreement). It sends the amounts it shows; when they changed meanwhile the API
 * settles nothing and the dialog shows the new ones. Above the caps the API keeps it as a request
 * for a second admin: the dialog then says that nothing moved yet and where it waits.
 */
export function SettleCreditDialog({
  customerId,
  customerName,
  csrfToken,
  zone,
  onClose,
  onSettled,
}: {
  readonly customerId: string;
  readonly customerName: string;
  readonly csrfToken: string;
  /** The IANA zone the expiry of a request is shown in (ADR-0005). */
  readonly zone: string;
  readonly onClose: () => void;
  readonly onSettled: () => void;
}) {
  const t = useTranslations('wallet');
  const tr = useTranslations('route');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [outcome, setOutcome] = useState('');
  const [reference, setReference] = useState('');
  const [ticket, setTicket] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [wrong, setWrong] = useState<readonly Field[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  // Counts the failed answers: each takes focus to its banner once, typing afterwards does not.
  const [alerts, setAlerts] = useState(0);
  const [pending, setPending] = useState(false);
  // Kept for a second admin: what the API answered.
  const [waiting, setWaiting] = useState<CreditSettlement | null>(null);
  const busy = useRef(false);
  // One key per request as sent: a retry after a lost answer keeps it, a changed request does not.
  const key = useRef<{ readonly of: string; readonly value: string } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  const read = useCallback(async () => {
    const result = await callApi<CustomerWallet>(
      'GET',
      `wallet/admin/customers/${encodeURIComponent(customerId)}`,
    );
    if (result.ok) setLoad({ state: 'ready', wallet: result.body });
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (['wallet.disabled', 'wallet.customer-not-found'].includes(result.failure.code)) {
      setLoad({ state: 'refused', problem: walletProblemOf(result.failure, 'settle') });
    } else setLoad({ state: 'failed' });
  }, [customerId]);
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => {
    if (alerts > 0) alertRef.current?.focus();
  }, [alerts]);

  const wallet = load.state === 'ready' ? load.wallet : null;
  const known = wallet !== null && decimalsOf(wallet.currency) !== null;
  const money = (minor: string) =>
    wallet === null ? '' : formatMinor(minor, wallet.currency, locale);
  const hasRefund = wallet !== null && wallet.availableRefund !== '0';
  const paidBack = hasRefund && outcome === 'paid-back';
  // Why there is no form: what must happen first, or that nothing is left to settle.
  const stopped =
    wallet === null
      ? null
      : !known
        ? 'currency'
        : wallet.settlementWaits
          ? 'waits'
          : wallet.held !== '0'
            ? 'held'
            : wallet.available === '0'
              ? 'nothing'
              : wallet.accountStatus === 'active'
                ? null
                : 'account';
  const canSettle = wallet !== null && stopped === null && waiting === null;
  // Surely above a cap. The admin's other settlements of the day count too, and the API knows them:
  // it decides, and may answer "waits" where this says nothing.
  const overCap =
    wallet !== null &&
    (BigInt(wallet.availableRefund) > BigInt(wallet.issueCap) ||
      BigInt(wallet.available) > BigInt(wallet.dailyCap));

  function alertOf(next: string) {
    setProblem(next);
    setAlerts((count) => count + 1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || wallet === null || !canSettle || !agreed) return;
    const ticketRef = ticket.trim();
    const paymentReference = reference.trim();
    const bad: Field[] = [
      ...(hasRefund && !REFUND_OUTCOMES.includes(outcome as RefundOutcome)
        ? (['outcome'] as const)
        : []),
      ...(paidBack && !isPaymentReference(paymentReference) ? (['reference'] as const) : []),
      ...(isTicket(ticketRef) ? [] : (['ticket'] as const)),
    ];
    setWrong(bad);
    if (bad.length > 0) {
      alertOf('check');
      return;
    }
    setProblem(null);
    const request = {
      promo: wallet.availablePromo,
      refund: wallet.availableRefund,
      currency: wallet.currency,
      ...(hasRefund ? { refundOutcome: outcome } : {}),
      ...(paidBack ? { paymentReference } : {}),
      ticketRef,
      customerAgreed: true,
    };
    const signature = JSON.stringify(request);
    if (key.current?.of !== signature) {
      key.current = { of: signature, value: `settle-${crypto.randomUUID()}` };
    }
    busy.current = true;
    setPending(true);
    const result = await guarded<CreditSettlement>(
      'POST',
      `wallet/admin/customers/${encodeURIComponent(customerId)}/settlements`,
      { ...request, idempotencyKey: key.current.value },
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
        setAgreed(false);
        alertOf(`settlement-was-${status}`);
      } else onSettled();
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (isDefiniteRefusal(result.failure)) key.current = null;
    const failed = failedFields(result.failure).flatMap((path) => FIELD_OF[path] ?? []);
    setWrong(failed);
    alertOf(failed.length > 0 ? 'check' : walletProblemOf(result.failure, 'settle'));
    if (['wallet.balance-changed', 'wallet.credit-held'].includes(result.failure.code)) {
      // The new amounts need new answers: what was paid back may no longer be all of it.
      setAgreed(false);
      setOutcome('');
      setReference('');
      void read();
    }
  }

  const errorOf = (field: Field) =>
    wrong.includes(field) ? t(`settle.error.${field}`) : undefined;
  const right = (field: Field) => {
    const left = wrong.filter((one) => one !== field);
    setWrong(left);
    if (left.length === 0) setProblem((now) => (now === 'check' ? null : now));
  };
  const refundAmount = wallet === null ? '' : money(wallet.availableRefund);

  return (
    <Dialog
      open
      size="form"
      title={t('settle.title', { name: customerName })}
      onClose={() => (pending ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t(canSettle || load.state === 'loading' ? 'cancel' : 'credit.close')}
          </Button>
          {canSettle ? (
            <Button
              type="submit"
              form={FORM_ID}
              variant="destructive-solid"
              loading={pending}
              disabled={!agreed}
            >
              {t(overCap ? 'settle.ask' : 'settle.confirm', { amount: money(wallet.available) })}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null || stopped !== null ? null : (
          <div ref={alertRef} tabIndex={-1}>
            <Banner tone="critical">
              {problem === 'check' ? t('credit.check-fields') : t(`error.${problem}`)}
            </Banner>
          </div>
        )}
        {waiting !== null ? (
          <SettlementWaits settlement={waiting} zone={zone} />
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
          <Banner tone="critical">{t('settle.stopped.currency')}</Banner>
        ) : (
          <>
            {stopped === null ? <p>{t('settle.body')}</p> : null}
            {stopped === null && overCap ? (
              <Banner tone="attention">{t('settle.over-cap')}</Banner>
            ) : null}
            <DataList
              missing=""
              rows={[
                {
                  label: t('settle.promo'),
                  value: money(load.wallet.availablePromo),
                },
                {
                  label: t('settle.refund'),
                  value: money(load.wallet.availableRefund),
                },
                ...(load.wallet.held === '0'
                  ? []
                  : [{ label: t('credit.held'), value: money(load.wallet.held) }]),
              ]}
            />
            {stopped === null ? null : (
              <Banner tone={stopped === 'nothing' ? 'info' : 'attention'}>
                {t(`settle.stopped.${stopped}`)}
                {stopped === 'waits' ? (
                  <>
                    {' '}
                    <SettlementsLink />
                  </>
                ) : null}
              </Banner>
            )}
          </>
        )}
        {!canSettle ? null : (
          <form
            id={FORM_ID}
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => void submit(event)}
          >
            {!hasRefund ? null : (
              <RadioGroup
                name="refundOutcome"
                legend={t('settle.outcome.legend', { amount: refundAmount })}
                note={t('settle.outcome.note')}
                value={outcome}
                disabled={pending}
                options={REFUND_OUTCOMES.map((value) => ({
                  value,
                  label: t(`settle.outcome.${value}`),
                  help: t(`settle.outcome.${value}-help`, { amount: refundAmount }),
                }))}
                error={errorOf('outcome')}
                onChange={(value) => {
                  setOutcome(value);
                  // The customer agreed to the other answer, not to this one.
                  setAgreed(false);
                  right('outcome');
                }}
              />
            )}
            {!paidBack ? null : (
              <TextField
                name="paymentReference"
                label={t('settle.reference.label')}
                help={t('settle.reference.help')}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                maxLength={64}
                value={reference}
                disabled={pending}
                error={errorOf('reference')}
                onChange={(event) => {
                  setReference(event.target.value);
                  right('reference');
                }}
              />
            )}
            <TextField
              name="ticketRef"
              label={t('settle.ticket.label')}
              help={t('settle.ticket.help')}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              maxLength={64}
              value={ticket}
              disabled={pending}
              error={errorOf('ticket')}
              onChange={(event) => {
                setTicket(event.target.value);
                right('ticket');
              }}
            />
            <CheckboxRow
              name="customerAgreed"
              label={
                hasRefund && outcome === 'given-up'
                  ? t('settle.agreed-given-up', { amount: refundAmount })
                  : t('settle.agreed')
              }
              checked={agreed}
              disabled={pending}
              onChange={(event) => setAgreed(event.target.checked)}
            />
          </form>
        )}
      </div>
    </Dialog>
  );
}

/** What the dialog says once the request waits; it takes the focus, the form is gone. */
function SettlementWaits({
  settlement,
  zone,
}: {
  readonly settlement: CreditSettlement;
  readonly zone: string;
}) {
  const t = useTranslations('wallet');
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      <Banner tone="info" title={t('settle.waits.title')}>
        {t('settle.waits.body')}
      </Banner>
      {settlement.expiresAt === null ? null : (
        <p>
          {t('settle.waits.expires', {
            when: shortInstantInZone(settlement.expiresAt, locale, zone),
          })}
        </p>
      )}
      <p>
        <SettlementsLink />
      </p>
    </div>
  );
}

function SettlementsLink() {
  const t = useTranslations('wallet');
  return (
    <a className="font-medium text-link underline" href={SETTLEMENTS_HREF}>
      {t('settlements.open')}
    </a>
  );
}
