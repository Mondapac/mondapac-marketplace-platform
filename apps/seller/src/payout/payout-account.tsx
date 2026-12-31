'use client';

import {
  ActionRow,
  Badge,
  Banner,
  Button,
  SettingRow,
  SettingsPage,
  SettingsSection,
  StepUpCodeDialog,
  toast,
  type BadgeTone,
  type StepUpCodeOutcome,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstant, known } from '../catalog/format.ts';
import { CODE_LENGTH, useStepUpCodeLabels } from '../step-up/step-up.tsx';
import { ChangeReport } from './change-report.tsx';
import { payoutProblemOf } from './errors.ts';
import { payoutLinkTarget } from './stand-in-link.ts';
import {
  CHANGE_KINDS,
  STATUSES,
  isHeld,
  type PayoutAccount,
  type PayoutLink,
  type StripeReturn,
} from './types.ts';

const TONE: Record<string, BadgeTone> = {
  'not-connected': 'neutral',
  'not-started': 'neutral',
  pending: 'attention',
  enabled: 'success',
  restricted: 'attention',
  rejected: 'critical',
};

/** Where the seller is sent: only the Stripe address the API returned, as an https address. */
function stripeAddress(body: PayoutLink | null): string | null {
  return typeof body?.url === 'string' && body.url.startsWith('https://') ? body.url : null;
}

/**
 * The payout account of the Seller Owner (Stripe Connect): status, waiting period, recent
 * changes and the one action that opens Stripe. The action asks for a code from the
 * authenticator app (or a backup code) first, in the panel's shared code dialog. The Stripe address is used once and never kept.
 */
export function PayoutAccountView({
  initial,
  csrfToken,
  canManage,
  back,
  notice,
}: {
  readonly initial: PayoutAccount;
  readonly csrfToken: string;
  readonly canManage: boolean;
  readonly back: StripeReturn;
  /** What follows while the account is not ready; it may draw nothing. */
  readonly notice?: ReactNode;
}) {
  const t = useTranslations('payout');
  const router = useRouter();
  const locale = useLocale();
  const zone = useTimeZone();
  const [account, setAccount] = useState(initial);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const codeLabels = useStepUpCodeLabels(t('dialog.action'));

  const status = known(account.status, STATUSES);
  const connected = status !== 'not-connected';
  /** Closed at Stripe: only a new account helps, and not before our team has settled a report. */
  const closed = account.replacement !== null;
  const replaceable = account.replacement === 'available';
  const held = isHeld(account.changes);
  // A report holds the money whatever the waiting period says, and a closed account waits for nothing.
  const coolingOff =
    !held &&
    !closed &&
    account.coolingOffUntil !== null &&
    new Date(account.coolingOffUntil).getTime() > Date.now();
  const reportable = account.changes.some((change) => change.report === null);
  const actionKey = replaceable
    ? 'replace'
    : status === 'not-connected'
      ? 'connect'
      : status === 'enabled' || status === 'rejected'
        ? 'review'
        : 'continue';

  async function submit(code: string): Promise<StepUpCodeOutcome> {
    const result = await callApi<PayoutLink>(
      'POST',
      connected && !closed
        ? 'payments/seller/payout-account/link'
        : 'payments/seller/payout-account',
      { code },
      csrfToken,
    );
    if (result.ok) {
      const url = stripeAddress(result.body);
      if (url === null) return { kind: 'problem', message: t('error.unavailable') };
      // Leave this page for Stripe; the address is not stored or logged. The dialog stays busy.
      window.location.assign(payoutLinkTarget(url));
      return { kind: 'verified' };
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'verified' };
    }
    const failure = payoutProblemOf(result.failure);
    // A wrong code clears the boxes; a lock-out counts down; anything else keeps what was typed.
    if (failure.key === 'invalid') return { kind: 'invalid' };
    if (failure.key === 'locked' || failure.key === 'throttled')
      return { kind: 'locked', seconds: result.failure.details?.retryAfterSeconds ?? 60 };
    return {
      kind: 'problem',
      message: t(`error.${failure.key}`, { minutes: failure.minutes ?? 1 }),
    };
  }

  async function check() {
    setChecking(true);
    setCheckFailed(false);
    const result = await callApi<PayoutAccount>('GET', 'payments/seller/payout-account');
    setChecking(false);
    if (result.ok) {
      setAccount(result.body);
      toast.success(t('checked'));
      // The notice above comes from the server: it follows the new state.
      router.refresh();
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setCheckFailed(true);
  }

  const banners = [
    back === 'return' ? (
      <Banner key="return" tone="info" title={t('back.return.title')}>
        {t('back.return.body')}
      </Banner>
    ) : null,
    back === 'refresh' ? (
      <Banner key="refresh" tone="attention" title={t('back.refresh.title')}>
        {t('back.refresh.body')}
      </Banner>
    ) : null,
  ].filter((node) => node !== null);

  return (
    <SettingsPage
      title={t('title')}
      banner={
        banners.length === 0 && notice === undefined ? undefined : (
          // The notice may draw nothing: no empty gap above the page then.
          <div className="flex flex-col gap-3 empty:hidden">
            {notice}
            {banners}
          </div>
        )
      }
    >
      <SettingsSection title={t('status.title')}>
        <SettingRow label={t('status.account')} plain>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={TONE[status] ?? 'neutral'}>
              {t(`status.${closed ? 'closed' : status}`)}
            </Badge>
            {connected && !closed && !coolingOff ? (
              <Badge tone={account.ready && !held ? 'success' : 'neutral'}>
                {t(account.ready && !held ? 'ready.yes' : 'ready.no')}
              </Badge>
            ) : null}
          </div>
          <p className="mt-2 text-fg-secondary">
            {t(
              closed
                ? `status.about.${replaceable ? 'closed' : 'closed-review'}`
                : `status.about.${status !== 'enabled' ? status : held ? 'held' : coolingOff ? 'waiting' : status}`,
            )}
          </p>
        </SettingRow>
        {connected && !closed ? (
          <>
            <SettingRow label={t('field.requirements')} plain>
              <p className="font-medium">
                {account.requirementsDue === 0
                  ? t('requirements.none')
                  : t('requirements.due', { count: account.requirementsDue })}
              </p>
            </SettingRow>
            <SettingRow label={t('field.past-due')} plain>
              <p className="font-medium">{t(account.requirementsPastDue ? 'yes' : 'no')}</p>
            </SettingRow>
          </>
        ) : null}
        <div className="flex flex-col gap-3 px-5 py-4 empty:hidden">
          {account.requirementsPastDue && !closed ? (
            <Banner tone="critical">{t('past-due')}</Banner>
          ) : null}
          {held ? (
            <Banner tone="attention" title={t('report.held.title')}>
              {t('report.held.body')}
            </Banner>
          ) : null}
          {coolingOff && account.coolingOffUntil !== null ? (
            <Banner tone="attention" title={t('cooling-off.title')}>
              {t('cooling-off.body', {
                until: formatInstant(account.coolingOffUntil, locale, zone),
              })}
              {account.payoutsPaused ? ` ${t('cooling-off.paused')}` : ''}
            </Banner>
          ) : null}
          {!coolingOff && account.payoutsPaused && !held && !closed ? (
            <Banner tone="attention">{t('cooling-off.paused')}</Banner>
          ) : null}
          {canManage ? (
            account.secondFactorActive ? (
              <ActionRow>
                {closed && !replaceable ? null : (
                  <Button type="button" onClick={() => setOpen(true)}>
                    {t(`action.${actionKey}`)}
                  </Button>
                )}
                {connected ? (
                  <Button
                    type="button"
                    variant="secondary"
                    loading={checking}
                    onClick={() => void check()}
                  >
                    {t('action.check')}
                  </Button>
                ) : null}
              </ActionRow>
            ) : (
              <Banner tone="info" title={t('second-factor.title')}>
                <p>{t('second-factor.body')}</p>
                <a
                  href="/account/security"
                  className="inline-flex min-h-12 items-center font-medium text-link underline"
                >
                  {t('second-factor.link')}
                </a>
              </Banner>
            )
          ) : null}
          {checkFailed ? <Banner tone="critical">{t('error.check')}</Banner> : null}
        </div>
      </SettingsSection>
      <SettingsSection title={t('changes.title')}>
        <div className="px-5 py-4">
          {reportable && !account.secondFactorActive ? (
            <p className="mb-3 text-fg-secondary">{t('report.no-second-factor')}</p>
          ) : null}
          {account.changes.length === 0 ? (
            <p className="text-fg-muted">{t('changes.empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line-row">
              {account.changes.map((change) => (
                <li
                  key={change.id}
                  className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[minmax(0,var(--mp-size-data-label))_minmax(0,1fr)] sm:gap-x-6"
                >
                  <span className="text-fg-muted">
                    {formatInstant(change.detectedAt, locale, zone)}
                  </span>
                  <div className="flex flex-col gap-2">
                    <span className="font-medium">
                      {t(`changes.kind.${known(change.kind, CHANGE_KINDS)}`)}
                    </span>
                    <ChangeReport
                      change={change}
                      csrfToken={csrfToken}
                      canReport={account.secondFactorActive}
                      onAccount={setAccount}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SettingsSection>
      {open ? (
        <StepUpCodeDialog
          labels={codeLabels}
          length={CODE_LENGTH}
          onSubmit={submit}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </SettingsPage>
  );
}
