'use client';

import { ActionRow, Banner, Button, DataList, Dialog, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { CustomerSelect } from '../customers/customer-select.tsx';
import { isUuid } from '../sales/search-route.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { shortId } from '../shared/short-id.ts';
import { CREDIT_FORM_ID, CreditForm, type IssueKeys } from './credit-form.tsx';
import { wordFor } from './labels.ts';
import { formatMinor } from './money.ts';
import type { AdminCredit, CustomerWallet } from './types.ts';

/** Who the dialog opens for: `name` is null when it is not known (or not for this admin) yet. */
export interface CreditCustomer {
  readonly accountId: string;
  readonly name: string | null;
}

/** What a link or a button asks the dialog for. */
export type CreditAsk =
  | { readonly kind: 'choose' }
  | { readonly kind: 'invalid-link' }
  | { readonly kind: 'customer'; readonly customer: CreditCustomer };

/**
 * Give one customer store credit: find the customer, see the balance and the caller's limits, then
 * the amount, the reason and a note. The result takes the form's place. Without the permission to
 * issue, the same dialog shows the balance only. The API decides whether the credit is given now or
 * waits for a second admin. Nothing in a link fills in an amount or sends the form.
 */
export function GiveCreditDialog({
  ask,
  canIssue,
  canViewSettings,
  canSearchCustomers,
  csrfToken,
  issueKeys,
  onClose,
  onIssued,
  onShowPending,
}: {
  readonly ask: CreditAsk;
  readonly canIssue: boolean;
  readonly canViewSettings: boolean;
  /** `customers.customers.view`: without it a customer is named by the full account id. */
  readonly canSearchCustomers: boolean;
  readonly csrfToken: string;
  /** Held by the page, so closing the dialog after a lost answer keeps the keys for the retry. */
  readonly issueKeys: RefObject<IssueKeys>;
  readonly onClose: () => void;
  /** Given, or sent for approval: the list reads its rows again behind the dialog. */
  readonly onIssued: () => void;
  readonly onShowPending: () => void;
}) {
  const t = useTranslations('wallet');
  const [customer, setCustomer] = useState<CreditCustomer | null>(
    ask.kind === 'customer' ? ask.customer : null,
  );
  // The search stays while a customer is chosen, and comes back when a given one is not found.
  const [choosing, setChoosing] = useState(ask.kind !== 'customer');
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [result, setResult] = useState<{
    readonly credit: AdminCredit;
    readonly wallet: CustomerWallet;
  } | null>(null);
  // Give again takes the focus with it: its own button is gone.
  const [round, setRound] = useState(0);
  const formTop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (round > 0) formTop.current?.focus();
  }, [round]);
  const name = customer?.name ?? null;
  const title = !canIssue
    ? t('credit.balance-title')
    : name === null
      ? t('credit.title')
      : t('credit.title-for', { name });
  const close = () => (pending ? undefined : onClose());

  const actions =
    result !== null ? (
      <>
        <Button variant="secondary" onClick={onClose}>
          {t('credit.close')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setResult(null);
            setRound((now) => now + 1);
          }}
        >
          {t('result.again')}
        </Button>
      </>
    ) : !canIssue ? (
      <Button variant="secondary" onClick={onClose}>
        {t('credit.close')}
      </Button>
    ) : (
      <>
        <Button variant="secondary" disabled={pending} onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit" form={CREDIT_FORM_ID} loading={pending} disabled={!ready}>
          {t('credit.submit')}
        </Button>
      </>
    );

  return (
    <Dialog open size="form" title={title} onClose={close} actions={actions}>
      {result !== null ? (
        <CreditResult {...result} onShowPending={onShowPending} />
      ) : (
        <div ref={formTop} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          {ask.kind === 'invalid-link' && customer === null ? (
            <Banner tone="attention">{t('credit.invalid-link')}</Banner>
          ) : null}
          {!choosing ? null : canSearchCustomers ? (
            <CustomerSelect
              value={
                customer === null
                  ? null
                  : { ...customer, name: customer.name ?? shortId(customer.accountId) }
              }
              disabled={pending}
              csrfToken={csrfToken}
              onChange={setCustomer}
            />
          ) : (
            <CustomerIdField
              disabled={pending}
              onCustomer={(accountId) =>
                // The same id again keeps the form as it is.
                setCustomer((now) =>
                  now?.accountId === accountId ? now : { accountId, name: null },
                )
              }
            />
          )}
          {customer === null ? null : (
            <CreditForm
              // A new customer is a new form: its own fields and balance.
              key={customer.accountId}
              customerId={customer.accountId}
              canIssue={canIssue}
              canViewSettings={canViewSettings}
              csrfToken={csrfToken}
              issueKeys={issueKeys}
              onPending={setPending}
              onReady={setReady}
              onNamed={(accountId, found) =>
                // Only ever the name of the customer chosen now.
                setCustomer((now) =>
                  now?.accountId === accountId && now.name !== found
                    ? { ...now, name: found }
                    : now,
                )
              }
              onNotFound={() => setChoosing(true)}
              onIssued={(credit, wallet) => {
                setResult({ credit, wallet });
                onIssued();
              }}
            />
          )}
        </div>
      )}
    </Dialog>
  );
}

/** For an admin who may not see customers: the full account id, checked here, never searched. */
function CustomerIdField({
  disabled,
  onCustomer,
}: {
  readonly disabled: boolean;
  readonly onCustomer: (accountId: string) => void;
}) {
  const t = useTranslations('wallet.credit');
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  function show(event: FormEvent) {
    event.preventDefault();
    const id = text.trim().toLowerCase();
    setWrong(!isUuid(id));
    if (isUuid(id)) onCustomer(id);
  }
  return (
    <form noValidate className="flex flex-col gap-3" onSubmit={show}>
      <TextField
        label={t('customer-id')}
        help={t('customer-id-help')}
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        value={text}
        disabled={disabled}
        error={wrong ? t('customer-id-error') : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setWrong(false);
        }}
      />
      <ActionRow>
        <Button type="submit" variant="secondary" disabled={disabled}>
          {t('show-balance')}
        </Button>
      </ActionRow>
    </form>
  );
}

/** What happened, in the form's place; it takes the focus. */
function CreditResult({
  credit,
  wallet,
  onShowPending,
}: {
  readonly credit: AdminCredit;
  /** The balance and limits the credit was asked on. */
  readonly wallet: CustomerWallet;
  readonly onShowPending: () => void;
}) {
  const t = useTranslations('wallet');
  const locale = useLocale();
  const instant = useInstant();
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => top.current?.focus(), []);
  const amount = formatMinor(credit.amount, credit.currency, locale);
  const waits = credit.status === 'pending';
  // A retry after a lost answer is answered with what became of the first one.
  const refused = credit.status === 'rejected' || credit.status === 'expired';
  const { approvalReason } = credit;
  return (
    <div ref={top} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      <Banner
        tone={waits || refused ? 'attention' : 'success'}
        title={t(
          refused
            ? 'result.refused.title'
            : waits
              ? 'result.pending.title'
              : 'result.granted.title',
        )}
      >
        {waits ? (
          <>
            <p>{t('result.pending.body', { amount })}</p>
            {approvalReason === 'issue-cap' || approvalReason === 'daily-cap' ? (
              <p>
                {t(`result.pending.${approvalReason}`, {
                  cap: formatMinor(
                    approvalReason === 'issue-cap' ? wallet.issueCap : wallet.dailyCap,
                    wallet.currency,
                    locale,
                  ),
                })}
              </p>
            ) : null}
            {credit.expiresAt === null ? null : (
              <p>{t('result.pending.expires', { when: instant(credit.expiresAt) })}</p>
            )}
          </>
        ) : (
          <p>{t(refused ? 'result.refused.body' : 'result.granted.body', { amount })}</p>
        )}
      </Banner>
      <DataList
        missing=""
        rows={[
          {
            label: t('list.details.customer'),
            value: (
              <span className="flex flex-col wrap-anywhere">
                <bdi>{wallet.customerName ?? wallet.customerEmail ?? credit.customerAccountId}</bdi>
                {wallet.customerName && wallet.customerEmail ? (
                  <bdi className="text-sm text-fg-muted">{wallet.customerEmail}</bdi>
                ) : null}
              </span>
            ),
          },
          { label: t('result.amount'), value: amount },
          { label: t('result.reason'), value: wordFor(t, 'credit.reason', credit.reasonCode) },
          {
            label: t('result.reference'),
            value: <span title={credit.id}>{shortId(credit.id)}</span>,
          },
          { label: t('result.time'), value: instant(credit.requestedAt) },
        ]}
      />
      {waits ? (
        <ActionRow>
          <Button variant="secondary" onClick={onShowPending}>
            {t('result.show-pending')}
          </Button>
        </ActionRow>
      ) : null}
    </div>
  );
}
