'use client';

import {
  Badge,
  Banner,
  DataList,
  LoadError,
  Select,
  TextAreaField,
  FormSkeleton,
  type BadgeTone,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { failedFields, isDefiniteRefusal, walletProblemOf } from './errors.ts';
import { decimalsOf, exampleAmount, formatMinor, isMore, parseAmount, sumMinor } from './money.ts';
import { MoneyField } from './money-field.tsx';
import {
  CREDIT_REASONS,
  NOTE_MAX,
  WALLET_STATES,
  type AdminCredit,
  type CustomerWallet,
  type WalletState,
} from './types.ts';

const ACCOUNT_TONE: Readonly<Record<CustomerWallet['accountStatus'], BadgeTone>> = {
  none: 'neutral',
  active: 'success',
  frozen: 'critical',
  closed: 'neutral',
};

const ACCOUNT_STATES: readonly string[] = ['none', 'active', 'frozen', 'closed'];

type Fields = { amount?: string; reason?: string; note?: string };

/** Control and format characters other than a line break: the API refuses a note with them. */
const NOTE_FORBIDDEN = /[^\P{C}\n]/u;

/** The form's id: the submit button stands in the dialog's footer, outside the form. */
export const CREDIT_FORM_ID = 'give-credit';

/**
 * The idempotency keys of the requests sent and not yet answered for certain, by what was asked.
 * `unclear`: an answer was lost, so the credit may exist; only its own success ends such a key.
 */
export type IssueKeys = Map<string, { readonly value: string; readonly unclear: boolean }>;

/**
 * The body of the Give credit dialog for one customer: who it is, the balance and the caller's
 * caps, then the form. The summary loads in the browser so errors stay in the dialog. The
 * idempotency key is made in code, kept while the same request is retried and replaced after a
 * final answer, so a double click (or closing and opening again) never double-issues.
 */
export function CreditForm({
  customerId,
  canIssue,
  canViewSettings,
  csrfToken,
  issueKeys,
  onPending,
  onReady,
  onNamed,
  onNotFound,
  onIssued,
}: {
  readonly customerId: string;
  /** wallet.credit.issue: without it the summary shows and the form is absent (the API decides). */
  readonly canIssue: boolean;
  readonly canViewSettings: boolean;
  readonly csrfToken: string;
  readonly issueKeys: RefObject<IssueKeys>;
  /** A credit is being sent: nothing may close the dialog or change the customer. */
  readonly onPending: (pending: boolean) => void;
  /** There is a form that can be sent. */
  readonly onReady: (ready: boolean) => void;
  /** The customer's name (or email) as this admin may see it. */
  readonly onNamed: (accountId: string, name: string) => void;
  readonly onNotFound: () => void;
  readonly onIssued: (credit: AdminCredit, wallet: CustomerWallet) => void;
}) {
  const t = useTranslations('wallet');
  const tr = useTranslations('route');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [summary, setSummary] = useState<CustomerWallet | null>(null);
  // The whole Market has the wallet off: the summary route answers wallet.disabled.
  const [marketOff, setMarketOff] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [fields, setFields] = useState<Fields>({});
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);

  // The dialog passes new functions at each render: the load must not start over for them.
  const tell = useRef({ onNamed, onNotFound });
  tell.current = { onNamed, onNotFound };
  // The answer for a customer who is no longer chosen says nothing about the one who is.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = useCallback(async () => {
    setLoadFailed(false);
    const result = await callApi<CustomerWallet>(
      'GET',
      `wallet/admin/customers/${encodeURIComponent(customerId)}`,
    );
    if (!live.current) return;
    if (result.ok) {
      const body = result.body;
      // A state the panel does not know is not shown as a guess.
      if (
        !WALLET_STATES.includes(body.marketStatus) ||
        !ACCOUNT_STATES.includes(body.accountStatus)
      ) {
        setLoadFailed(true);
        return;
      }
      setSummary(body);
      setMarketOff(false);
      setNotFound(false);
      const name = body.customerName ?? body.customerEmail ?? null;
      if (name !== null) tell.current.onNamed(customerId, name);
    } else if (result.failure.code === 'wallet.customer-not-found') {
      setNotFound(true);
      tell.current.onNotFound();
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (result.failure.code === 'wallet.disabled') setMarketOff(true);
    else setLoadFailed(true);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  // A failed submit moves focus to the summary banner.
  useLayoutEffect(() => {
    if (problem !== null) alertRef.current?.focus();
  }, [problem, fields]);

  const marketBlocked = summary !== null && summary.marketStatus !== 'active';
  const accountBlocked =
    summary !== null && (summary.accountStatus === 'frozen' || summary.accountStatus === 'closed');
  const disabled = marketBlocked || accountBlocked;
  const ready =
    canIssue &&
    summary !== null &&
    !disabled &&
    !loadFailed &&
    !notFound &&
    !marketOff &&
    decimalsOf(summary.currency) !== null;
  useEffect(() => {
    onReady(ready);
    return () => onReady(false);
  }, [ready, onReady]);

  if (loadFailed) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3"
        message={t('load-failed')}
        retryLabel={t('retry')}
        onRetry={() => void load()}
      />
    );
  }
  if (notFound) {
    return <Banner tone="attention">{t('error.customer-not-found')}</Banner>;
  }
  if (marketOff) {
    return (
      <Banner tone="attention">
        {t('error.disabled')}{' '}
        {canViewSettings ? (
          <a className="font-medium underline" href="/settings/wallet">
            {t('credit.open-switch')}
          </a>
        ) : null}
      </Banner>
    );
  }
  if (summary === null) {
    return <FormSkeleton label={t('loading')} slowLabel={tr('slow')} sections={[{ fields: 3 }]} />;
  }

  if (decimalsOf(summary.currency) === null) {
    return <Banner tone="critical">{t('error.currency-unsupported')}</Banner>;
  }
  const money = (minor: string) => formatMinor(minor, summary.currency, locale);
  const marketState: WalletState = summary.marketStatus;

  // The hint is advisory; the server decides.
  const typed = parseAmount(amount, summary.currency);
  const hint = !typed.ok
    ? null
    : isMore(typed.minor, summary.issueCap) ||
        isMore(sumMinor(summary.usedToday, typed.minor), summary.dailyCap)
      ? 'needs-approval'
      : 'immediate';

  function validate(): { fields: Fields; minor: string | null } {
    const next: Fields = {};
    let minor: string | null = null;
    const parsed = parseAmount(amount, summary!.currency);
    if (!parsed.ok) {
      next.amount = t(`credit.amount-error.${parsed.problem}`, {
        example: exampleAmount(summary!.currency),
      });
    } else if (isMore(parsed.minor, summary!.roomUnderCap)) {
      next.amount = t('credit.amount-error.cap', { room: money(summary!.roomUnderCap) });
    } else minor = parsed.minor;
    if (reason === '') next.reason = t('credit.reason-error');
    const trimmed = note.trim();
    if ([...trimmed].length > NOTE_MAX || NOTE_FORBIDDEN.test(trimmed)) {
      next.note = t('credit.note-error');
    }
    return { fields: next, minor };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || disabled) return;
    setProblem(null);
    const checked = validate();
    setFields(checked.fields);
    if (checked.minor === null || Object.keys(checked.fields).length > 0) {
      setProblem('check');
      return;
    }
    const trimmed = note.trim();
    const request = {
      customerAccountId: customerId,
      amount: checked.minor,
      currency: summary!.currency,
      reasonCode: reason,
      ...(trimmed === '' ? {} : { note: trimmed }),
    };
    // The same request keeps its key (a retry after a lost answer); a changed one gets a new key.
    const signature = JSON.stringify(request);
    const key = issueKeys.current.get(signature) ?? {
      value: `adm-${crypto.randomUUID()}`,
      unclear: false,
    };
    issueKeys.current.set(signature, key);
    busy.current = true;
    onPending(true);
    const result = await guarded<AdminCredit>(
      'POST',
      'wallet/admin/credits',
      { ...request, idempotencyKey: key.value },
      csrfToken,
    );
    busy.current = false;
    onPending(false);
    if (result.ok) {
      issueKeys.current.delete(signature);
      onIssued(result.body, summary!);
      return;
    }
    if (isStepUpCancelled(result)) return;
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    // Only a definite refusal ends the key; a lost or ambiguous answer keeps it for the retry, also
    // when the retry is then refused: the first one may have been applied.
    if (!isDefiniteRefusal(failure)) issueKeys.current.set(signature, { ...key, unclear: true });
    else if (!key.unclear) issueKeys.current.delete(signature);
    const code = walletProblemOf(failure, 'issue');
    if (code === 'validation-issue') {
      const failed = failedFields(failure);
      const next: Fields = {};
      if (failed.includes('amount') || failed.includes('currency')) {
        next.amount = t('credit.amount-error.format', {
          example: exampleAmount(summary!.currency),
        });
      }
      if (failed.includes('reasonCode')) next.reason = t('credit.reason-error');
      if (failed.includes('note')) next.note = t('credit.note-error');
      setFields(next);
      setProblem(Object.keys(next).length > 0 ? 'check' : code);
      return;
    }
    if (['disabled', 'paused', 'frozen', 'cap-exceeded', 'account-not-active'].includes(code)) {
      void load();
    }
    setProblem(code);
  }

  const name = summary.customerName ?? null;
  const email = summary.customerEmail ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 wrap-anywhere">
          {name === null && email === null ? (
            // Nobody may be mistaken for another: without a name the whole id is shown.
            <p className="font-medium text-fg">{summary.customerAccountId}</p>
          ) : (
            <>
              <p className="font-medium text-fg">
                <bdi>{name ?? email}</bdi>
              </p>
              {name === null || email === null ? null : (
                <p className="text-sm">
                  <bdi>{email}</bdi>
                </p>
              )}
            </>
          )}
        </div>
        <Badge tone={ACCOUNT_TONE[summary.accountStatus]}>
          {t(`credit.account.${summary.accountStatus}`)}
        </Badge>
      </div>
      <DataList
        missing=""
        rows={[
          { label: t('credit.available'), value: money(summary.available) },
          { label: t('credit.held'), value: money(summary.held) },
          { label: t('credit.balance-cap'), value: money(summary.balanceCap) },
          { label: t('credit.room'), value: money(summary.roomUnderCap) },
          // The caller's own limits, for who can give.
          ...(!canIssue
            ? []
            : [
                {
                  label: t('credit.used-today'),
                  value: t('credit.used-today-value', {
                    used: money(summary.usedToday),
                    cap: money(summary.dailyCap),
                  }),
                },
                {
                  label: t('credit.issue-cap'),
                  value: t('credit.issue-cap-value', { cap: money(summary.issueCap) }),
                },
              ]),
        ]}
      />
      {marketBlocked && canIssue ? (
        <Banner tone="attention">
          {t(`error.${marketState === 'off' ? 'disabled' : marketState}`)}{' '}
          {canViewSettings ? (
            <a className="font-medium underline" href="/settings/wallet">
              {t('credit.open-switch')}
            </a>
          ) : null}
        </Banner>
      ) : null}
      {!marketBlocked && accountBlocked && canIssue ? (
        <Banner tone="attention">{t('error.account-not-active')}</Banner>
      ) : null}
      {canIssue ? (
        <form
          id={CREDIT_FORM_ID}
          className="flex flex-col gap-4"
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          {problem === null ? null : (
            <div ref={alertRef} tabIndex={-1}>
              <Banner tone="critical">
                {problem === 'check' ? t('credit.check-fields') : t(`error.${problem}`)}
              </Banner>
            </div>
          )}
          <MoneyField
            label={t('credit.amount', { currency: summary.currency })}
            name="amount"
            value={amount}
            disabled={disabled}
            help={t('credit.amount-help', { room: money(summary.roomUnderCap) })}
            error={fields.amount}
            onChange={(event) => setAmount(event.target.value)}
            status={
              <span aria-live="polite" className="block min-h-5 text-sm">
                {hint === null ? null : (
                  <span
                    className={hint === 'needs-approval' ? 'text-attention-fg' : 'text-success-fg'}
                  >
                    {t(`credit.hint.${hint}`)}
                  </span>
                )}
              </span>
            }
          />
          <Select
            label={t('credit.reason-label')}
            name="reasonCode"
            placeholder={t('credit.reason-placeholder')}
            value={reason}
            disabled={disabled}
            options={CREDIT_REASONS.map((code) => ({
              value: code,
              label: t(`credit.reason.${code}`),
            }))}
            error={fields.reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <TextAreaField
            label={t('credit.note-label')}
            name="note"
            rows={4}
            value={note}
            disabled={disabled}
            help={t('credit.note-help')}
            counter={t('credit.note-counter', { count: [...note].length, max: NOTE_MAX })}
            error={fields.note}
            onChange={(event) => setNote(event.target.value)}
          />
        </form>
      ) : null}
    </div>
  );
}
