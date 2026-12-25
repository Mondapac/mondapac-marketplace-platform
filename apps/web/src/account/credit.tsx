'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatMoney } from '../format/money.ts';
import { ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import { AccountFrame, useInstantDay } from './account-area.tsx';
import { HISTORY_PATH } from './rewards/history-parts.tsx';
import { useWallet } from './wallet-api.ts';

/**
 * Store credit ("You" hub PR 3): what the buyer can spend now, what is set aside for orders in
 * progress and the promo credit that ends soon, from `GET wallet/me`. Read only. While the Market
 * pauses or freezes its wallet the credit is kept but cannot be spent, and the page says so; with
 * the wallet off (or in the sample store) the page says the store offers no credit. What came and
 * went is on the rewards history. Promo codes wait for a buyer read of them
 * (FE-20261206-buyer-promo-codes-list).
 */
export function StoreCredit() {
  const t = useTranslations('account.credit');
  const history = useTranslations('account.history');
  const title = useTranslations('account.titles')('credit');
  const locale = useLocale();
  const day = useInstantDay();
  const { state, retry } = useWallet();
  const money = (m: Parameters<typeof formatMoney>[0]) => ltr(formatMoney(m, locale), locale);
  return (
    <AccountFrame title={title}>
      {state.kind === 'loading' ? (
        <section className="ac-card you-credit" aria-busy="true">
          <p className="you-credit-wait">{t('loading')}</p>
        </section>
      ) : state.kind === 'off' ? (
        <section className="ac-empty">
          <Icon name="card" />
          <h2>{t('off-title')}</h2>
          <p>{t('off-body')}</p>
        </section>
      ) : state.kind === 'failed' ? (
        <section className="ac-card you-credit" role="alert">
          <p>{t('failed')}</p>
          <button type="button" className="btn ghost small" onClick={retry}>
            {t('retry')}
          </button>
        </section>
      ) : (
        <>
          <section className="ac-card you-credit" aria-labelledby="you-credit-h">
            <h2 id="you-credit-h">{t('available')}</h2>
            <p className="you-credit-sum">{money(state.wallet.available)}</p>
            {state.wallet.held.amount > 0 ? (
              <p className="you-credit-line">{t('held', { amount: money(state.wallet.held) })}</p>
            ) : null}
            {state.wallet.status !== 'active' ? (
              <p className="you-credit-line you-credit-paused">
                <Icon name="info" />
                <span>{t('paused')}</span>
              </p>
            ) : state.wallet.available.amount <= 0 && state.wallet.held.amount <= 0 ? (
              <p className="you-credit-line">{t('none')}</p>
            ) : null}
            <Link className="lnk" href={HISTORY_PATH}>
              {history('from-credit')}
            </Link>
          </section>
          {state.wallet.expiringSoon.length > 0 ? (
            <section className="ac-card you-credit" aria-labelledby="you-credit-soon">
              <h2 id="you-credit-soon">{t('expiring-title')}</h2>
              <ul className="you-credit-list">
                {state.wallet.expiringSoon.map((lot) => (
                  <li key={`${lot.expiresAt}-${lot.amount.amount}`}>
                    <Icon name="clock" />
                    <span>
                      {t('expiring', {
                        amount: money(lot.amount),
                        day: day(lot.expiresAt, lot.expiresAt.slice(0, 10)),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </AccountFrame>
  );
}
