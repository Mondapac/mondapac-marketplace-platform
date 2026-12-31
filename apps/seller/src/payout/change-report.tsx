'use client';

import {
  ActionRow,
  Button,
  Dialog,
  StepUpCodeDialog,
  toast,
  type StepUpCodeOutcome,
} from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstant, known } from '../catalog/format.ts';
import { CODE_LENGTH, useStepUpCodeLabels } from '../step-up/step-up.tsx';
import { payoutProblemOf } from './errors.ts';
import { CHANGE_KINDS, type PayoutAccount, type PayoutChange } from './types.ts';

/** `report`: "This wasn't me". `withdraw`: the owner says that it was theirs after all. */
type Step = 'report' | 'withdraw';

/**
 * What one change of the payout account says about "This wasn't me", and the step the owner may take.
 * Each step is explained first and then asks for a two-step code, spent on this one request.
 */
export function ChangeReport({
  change,
  csrfToken,
  canReport,
  onAccount,
}: {
  readonly change: PayoutChange;
  readonly csrfToken: string;
  /** The owner has two-step sign-in on: the server asks for a code. */
  readonly canReport: boolean;
  readonly onAccount: (account: PayoutAccount) => void;
}) {
  const t = useTranslations('payout');
  const locale = useLocale();
  const zone = useTimeZone();
  const [asked, setAsked] = useState<{ step: Step; at: 'explain' | 'code' } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { report } = change;
  const step: Step | null =
    report === null
      ? 'report'
      : report.state === 'open' && report.channel === 'seller-panel'
        ? 'withdraw'
        : null;
  const codeLabels = useStepUpCodeLabels(t(`report.${asked?.step ?? 'report'}.code`));
  const at = (instant: string) => formatInstant(instant, locale, zone);

  async function submit(code: string): Promise<StepUpCodeOutcome> {
    const current = asked?.step ?? 'report';
    const result = await callApi<PayoutAccount>(
      'POST',
      `payments/seller/payout-account/changes/${encodeURIComponent(change.id)}/${current}`,
      { code },
      csrfToken,
    );
    if (result.ok) {
      onAccount(result.body);
      setAsked(null);
      toast.success(t(`report.${current}.done`));
      // The button that was used is gone.
      setTimeout(() => box.current?.focus(), 0);
      return { kind: 'verified' };
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'verified' };
    }
    const failure = payoutProblemOf(result.failure);
    if (failure.key === 'invalid') return { kind: 'invalid' };
    if (failure.key === 'locked' || failure.key === 'throttled')
      return { kind: 'locked', seconds: result.failure.details?.retryAfterSeconds ?? 60 };
    return {
      kind: 'problem',
      message: t(`error.${failure.key}`, { minutes: failure.minutes ?? 1 }),
    };
  }

  function words(): string[] {
    if (report === null) return [];
    if (report.state === 'settled') {
      return [
        t(report.resolution === 'account-closed' ? 'report.state.closed' : 'report.state.settled', {
          date: at(report.resolvedAt ?? report.reportedAt),
        }),
      ];
    }
    return [
      report.state === 'withdrawn'
        ? t('report.state.withdrawn', { date: at(report.withdrawnAt ?? report.reportedAt) })
        : t(report.channel === 'support' ? 'report.state.support' : 'report.state.open', {
            date: at(report.reportedAt),
          }),
      ...(report.pauseEndedAt === null
        ? []
        : [t('report.state.pause-ended', { date: at(report.pauseEndedAt) })]),
    ];
  }

  return (
    <div ref={box} tabIndex={-1} className="flex flex-col gap-2">
      {words().map((line) => (
        <p key={line} className="text-fg-secondary">
          {line}
        </p>
      ))}
      {step !== null && canReport ? (
        <ActionRow>
          <Button
            type="button"
            variant="secondary"
            aria-label={t(`report.${step}.button-label`, {
              change: t(`changes.kind.${known(change.kind, CHANGE_KINDS)}`),
              date: at(change.detectedAt),
            })}
            onClick={() => setAsked({ step, at: 'explain' })}
          >
            {t(`report.${step}.button`)}
          </Button>
        </ActionRow>
      ) : null}
      {step === 'withdraw' && !canReport ? (
        <p className="text-fg-secondary">{t('report.withdraw.no-second-factor')}</p>
      ) : null}
      {asked !== null ? (
        <Dialog
          open
          title={t(`report.${asked.step}.title`)}
          onClose={() => setAsked(null)}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setAsked(null)}>
                {t('report.cancel')}
              </Button>
              <Button type="button" onClick={() => setAsked({ step: asked.step, at: 'code' })}>
                {t(`report.${asked.step}.confirm`)}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p>
              <span className="font-medium">
                {t(`changes.kind.${known(change.kind, CHANGE_KINDS)}`)}
              </span>
              <br />
              <span className="text-fg-muted">{at(change.detectedAt)}</span>
            </p>
            <p>{t(`report.${asked.step}.body`)}</p>
            {asked.step === 'report' ? <p>{t('report.report.security')}</p> : null}
          </div>
        </Dialog>
      ) : null}
      {asked?.at === 'code' ? (
        <StepUpCodeDialog
          labels={codeLabels}
          length={CODE_LENGTH}
          onSubmit={submit}
          onCancel={() => setAsked({ step: asked.step, at: 'explain' })}
        />
      ) : null}
    </div>
  );
}
