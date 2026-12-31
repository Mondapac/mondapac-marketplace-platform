'use client';

import { toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import type { ConnectedAccountDetail, ConnectedAccountRow } from './types.ts';

export interface AccountCheck {
  readonly outcome: 'checked' | 'recent';
  /** Null for `recent`: that check compared nothing. */
  readonly bankCompared: boolean | null;
  readonly account: ConnectedAccountDetail;
}

/** Stripe has an account to read: a seller who never started one has nothing to check. */
export const canCheck = (row: Pick<ConnectedAccountRow, 'status'>): boolean =>
  row.status !== 'not-started';

/** The seller has something to finish, as the API's own rule says; it decides again. */
export const canRemind = (
  row: Pick<ConnectedAccountRow, 'status' | 'requirementsDue' | 'requirementsPastDue'>,
): boolean =>
  row.status === 'not-started' ||
  ((row.status === 'pending' || row.status === 'restricted') &&
    (row.requirementsDue > 0 || row.requirementsPastDue));

const NOT_NEEDED = [
  'reminded-today',
  'in-review',
  'rejected',
  'cooling-off',
  'ready',
  'seller-inactive',
] as const;

type Refusal =
  | (typeof NOT_NEEDED)[number]
  | 'not-started'
  | 'provider'
  | 'seller-not-found'
  | 'denied'
  | 'throttled'
  | 'session';

function refusalOf(failure: ApiFailure): Refusal | null {
  switch (failure.code) {
    case 'payments.reminder.not-needed':
      return NOT_NEEDED.find((reason) => reason === failure.details?.reason) ?? null;
    case 'payments.connected-account.not-started':
      return 'not-started';
    case 'payment.provider-unavailable':
      return 'provider';
    case 'payments.reminder.seller-not-found':
      return 'seller-not-found';
    case 'access.denied':
      return 'denied';
    case 'request.throttled':
      return 'throttled';
    case 'request.csrf':
      return 'session';
    default:
      return null;
  }
}

/** A refusal that says what is so, not that something failed. */
const CALM: readonly Refusal[] = [...NOT_NEEDED, 'not-started'];

/**
 * Check now (read one account at Stripe) and Remind seller (one mail to the store owner, at most
 * one a day). Each says that it runs and then its outcome in one toast, with the store's name; a
 * second press of the same action on the same seller does nothing while it runs.
 * `check` answers the account it read, `remind` whether the seller is reminded today: null and
 * false when it did not work.
 */
export function useAccountFollowUp(csrfToken: string) {
  const t = useTranslations('payments.follow-up');
  const busy = useRef(new Set<string>());

  async function run<T>(
    sellerId: string,
    store: string,
    action: 'check' | 'remind',
  ): Promise<T | Refusal | null> {
    const id = `account-${action}-${sellerId}`;
    toast.loading(t(`${action}.running`, { store }), { id });
    const result = await callApi<T>(
      'POST',
      `payments/admin/connected-accounts/${encodeURIComponent(sellerId)}/${action}`,
      undefined,
      csrfToken,
    );
    if (result.ok) return result.body;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return null;
    }
    const refusal = refusalOf(result.failure);
    const say = refusal !== null && CALM.includes(refusal) ? toast.info : toast.error;
    say(refusal === null ? t(`${action}.failed`, { store }) : t(`refused.${refusal}`), {
      id,
      description: refusal === null ? undefined : store,
    });
    return refusal;
  }
  const once = async <T>(key: string, work: () => Promise<T>, otherwise: T): Promise<T> => {
    if (busy.current.has(key)) return otherwise;
    busy.current.add(key);
    try {
      return await work();
    } finally {
      busy.current.delete(key);
    }
  };

  return {
    check: (sellerId: string, store: string): Promise<ConnectedAccountDetail | null> =>
      once(
        `check:${sellerId}`,
        async () => {
          const answer = await run<AccountCheck>(sellerId, store, 'check');
          if (answer === null || typeof answer === 'string') return null;
          const id = `account-check-${sellerId}`;
          if (answer.outcome === 'recent') toast.info(t('check.recent', { store }), { id });
          else if (answer.account.closedAt !== null)
            toast.info(t('check.closed', { store }), { id });
          // Before the account works, having no bank account yet is normal.
          else if (answer.bankCompared === false && answer.account.status !== 'pending') {
            toast.warning(t('check.bank-not-compared', { store }), { id });
          } else toast.success(t('check.done', { store }), { id });
          return answer.account;
        },
        null,
      ),
    remind: (sellerId: string, store: string): Promise<boolean> =>
      once(
        `remind:${sellerId}`,
        async () => {
          const answer = await run<{ readonly state: string }>(sellerId, store, 'remind');
          if (answer === 'reminded-today') return true;
          if (answer === null || typeof answer === 'string') return false;
          toast.success(t('remind.done', { store }), { id: `account-remind-${sellerId}` });
          return true;
        },
        false,
      ),
  };
}
