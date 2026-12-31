'use client';

import { Banner, Button, Card, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import type { ConnectedAccountDetail } from './types.ts';

const PROBLEMS: Readonly<Record<string, string>> = {
  'payments.connected-account.balance-remaining': 'balance',
  'payments.connected-account.already-closed': 'closed',
  'payments.connected-account.not-started': 'closed',
  'payment.provider-unavailable': 'provider',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
  'request.csrf': 'session',
};

/**
 * Closes the seller's account at Stripe, for good: explained first and then behind a two-step code (the
 * guarded call asks). Stripe refuses while money is in it. The seller can connect a new one afterwards.
 */
export function CloseAccount({
  account,
  store,
  csrfToken,
  onAccount,
}: {
  readonly account: ConnectedAccountDetail;
  readonly store: string;
  readonly csrfToken: string;
  readonly onAccount: (account: ConnectedAccountDetail) => void;
}) {
  const t = useTranslations('payments.accounts.close');
  const guarded = useGuardedCall();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  function dismiss() {
    if (busy.current) return;
    setOpen(false);
    setProblem(null);
  }

  async function send() {
    if (busy.current) return;
    setProblem(null);
    busy.current = true;
    setPending(true);
    const result = await guarded<ConnectedAccountDetail>(
      'POST',
      `payments/admin/connected-accounts/${encodeURIComponent(account.sellerId)}/close`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('done', { store }));
      // This card goes away with the account it closes; the page moves the focus.
      onAccount(result.body);
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(PROBLEMS[result.failure.code] ?? 'unknown');
  }

  return (
    <Card title={t('title')}>
      <p className="text-fg-secondary">{t('about')}</p>
      <div>
        <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
          {t('button')}
        </Button>
      </div>
      {open ? (
        <Dialog
          open
          title={t('ask')}
          onClose={dismiss}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={dismiss} disabled={pending}>
                {t('cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive-solid"
                loading={pending}
                onClick={() => void send()}
              >
                {t('confirm')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-medium wrap-anywhere">{store}</p>
            {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
            <p>{t('final')}</p>
            <p>{t('next')}</p>
          </div>
        </Dialog>
      ) : null}
    </Card>
  );
}
