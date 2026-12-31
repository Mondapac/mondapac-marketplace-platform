'use client';

import { ActionRow, Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { known } from '../sellers/format.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { CHANGE_KINDS, type ConnectedAccountChange, type ConnectedAccountDetail } from './types.ts';

type Step = 'report' | 'owner-confirmed' | 'account-closed';

const PROBLEMS: Readonly<Record<string, string>> = {
  'payments.payout-account.change-not-found': 'not-found',
  'payments.payout-account.report-not-withdrawn': 'not-withdrawn',
  'payments.payout-account.report-settled': 'settled',
  'payments.payout-account.not-closed': 'not-closed',
  'payments.payout-account.already-reported': 'already-reported',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
  'request.csrf': 'session',
};

/** The steps an admin may take on this change now; the server decides again. */
/** The account the change was made on is closed: the one of now, or an earlier one that was replaced. */
const isOnClosed = (
  change: ConnectedAccountChange,
  account: Pick<ConnectedAccountDetail, 'status' | 'accountNumber' | 'createdAt'>,
): boolean =>
  account.status === 'rejected' ||
  (account.accountNumber > 1 && Date.parse(change.detectedAt) <= Date.parse(account.createdAt));

export function stepsOf(
  change: ConnectedAccountChange,
  account: Pick<ConnectedAccountDetail, 'status' | 'accountNumber' | 'createdAt'>,
): readonly Step[] {
  const { report } = change;
  // Support reports beside the panel's report: somebody else may hold the panel.
  const support = report?.channel === 'support' ? [] : (['report'] as const);
  if (report === null || report.state === 'settled') return support;
  return [
    ...support,
    ...(report.state === 'withdrawn' && report.channel === 'seller-panel'
      ? (['owner-confirmed'] as const)
      : []),
    ...(isOnClosed(change, account) ? (['account-closed'] as const) : []),
  ];
}

/**
 * "This wasn't me" about one change of a seller's payout account: what was said, what is still needed,
 * and the admin's steps, each explained first and then behind a two-step code (the guarded call asks).
 */
export function ChangeReport({
  account,
  change,
  store,
  csrfToken,
  canManage,
  onAccount,
}: {
  readonly account: ConnectedAccountDetail;
  readonly change: ConnectedAccountChange;
  readonly store: string;
  readonly csrfToken: string;
  readonly canManage: boolean;
  readonly onAccount: (account: ConnectedAccountDetail) => void;
}) {
  const t = useTranslations('payments.accounts');
  const instant = useInstant();
  const guarded = useGuardedCall();
  const [step, setStep] = useState<Step | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const { report } = change;
  const steps = stepsOf(change, account);
  // A report about an account that is closed already: nothing is left to pause at Stripe.
  const late = step === 'report' && isOnClosed(change, account);
  const kind = t(`change.${known(change.kind, CHANGE_KINDS)}`);

  function close() {
    if (busy.current) return;
    setStep(null);
    setProblem(null);
  }

  async function send() {
    if (step === null || busy.current) return;
    setProblem(null);
    busy.current = true;
    setPending(true);
    const base = `payments/admin/connected-accounts/${encodeURIComponent(account.sellerId)}/changes/${encodeURIComponent(change.id)}`;
    const result = await guarded<ConnectedAccountDetail>(
      'POST',
      step === 'report' ? `${base}/report` : `${base}/resolve`,
      step === 'report' ? {} : { resolution: step },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onAccount(result.body);
      setStep(null);
      toast.success(t(`report.${step}.done`, { store }));
      // The button that was used is gone.
      setTimeout(() => box.current?.focus(), 0);
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(PROBLEMS[result.failure.code] ?? 'unknown');
  }

  function words(): string[] {
    if (report === null) return [];
    if (report.state === 'settled') {
      return [
        t(
          report.resolution === 'account-closed' ? 'report.state.closed' : 'report.state.confirmed',
          {
            date: instant(report.resolvedAt),
          },
        ),
      ];
    }
    const support = report.channel === 'support';
    return [
      t(support ? 'report.state.support' : 'report.state.open', {
        date: instant(report.reportedAt),
      }),
      ...(report.withdrawnAt === null
        ? []
        : [t('report.state.withdrawn', { date: instant(report.withdrawnAt) })]),
      ...(report.pauseEndedAt === null
        ? []
        : [t('report.state.pause-ended', { date: instant(report.pauseEndedAt) })]),
      ...(steps.some((name) => name !== 'report')
        ? []
        : [t(support ? 'report.next.support' : 'report.next.open')]),
    ];
  }

  return (
    <div ref={box} tabIndex={-1} className="flex flex-col gap-2">
      {words().map((line) => (
        <p key={line} className="text-fg-secondary">
          {line}
        </p>
      ))}
      {canManage && steps.length > 0 ? (
        <ActionRow>
          {steps.map((name) => (
            <Button
              key={name}
              type="button"
              variant="secondary"
              aria-label={t('report.button-label', {
                action: t(`report.${name}.button`),
                change: kind,
                date: instant(change.detectedAt),
              })}
              onClick={() => setStep(name)}
            >
              {t(`report.${name}.button`)}
            </Button>
          ))}
        </ActionRow>
      ) : null}
      {step === null ? null : (
        <Dialog
          open
          title={t(`report.${step}.title`)}
          onClose={close}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={close} disabled={pending}>
                {t('report.cancel')}
              </Button>
              <Button type="button" loading={pending} onClick={() => void send()}>
                {t(`report.${step}.confirm`)}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p>
              <span className="font-medium wrap-anywhere">{store}</span>
              <br />
              <span>{kind}</span>
              <br />
              <span className="text-fg-muted">{instant(change.detectedAt)}</span>
            </p>
            {problem === null ? null : (
              <Banner tone="critical">{t(`report.error.${problem}`)}</Banner>
            )}
            <p>{t(late ? 'report.report.closed-body' : `report.${step}.body`)}</p>
            <p>
              {t(
                late
                  ? 'report.report.closed-last'
                  : step === 'report'
                    ? 'report.report.last'
                    : 'report.hold-stays',
              )}
            </p>
          </div>
        </Dialog>
      )}
    </div>
  );
}
