'use client';

import { useLocale, useTranslations } from 'next-intl';
import { isolate, ltr } from '../i18n/bidi.ts';
import { formatMoney } from '../format/money.ts';
import Link from 'next/link';
import { Icon } from '../icons/icon.tsx';
import type { IconName } from '../icons/icon-paths.tsx';
import { useAccount } from './account-state.tsx';
import { GOING } from './you-orders.tsx';
import { useClub } from './club/club-api.ts';
import { useWallet } from './wallet-api.ts';

/**
 * The top of the account home ("You" hub, option D): a low cover band in the brand colours, the
 * buyer's initial, their full name as the page's h1, their default delivery address as a chip
 * (it opens Addresses) and Edit profile (Settings). The "Shopping with Mondapac since" line of the
 * design waits for the account's creation date in the session read (FE-20261206-buyer-account-since).
 */
export function YouProfile() {
  const t = useTranslations('account.you');
  const locale = useLocale();
  const { profile, addresses } = useAccount();
  const name = profile.fullName.trim();
  const home = addresses.find((a) => a.isDefault) ?? addresses[0];
  return (
    <section className="you-profile" aria-labelledby="you-name">
      <div className="you-cover" aria-hidden="true" />
      <div className="you-id">
        <span className="you-av" aria-hidden="true">
          {(name.charAt(0) || '?').toUpperCase()}
        </span>
        <div className="you-who">
          <h1 id="you-name">{name || t('no-name')}</h1>
          {home ? (
            <Link className="you-chip" href="/account/addresses">
              <Icon name="pin" />
              <span>
                <span className="sr-only">{t('deliver-to')} </span>
                {isolate(`${home.street}, ${home.suburb}`, locale)}
              </span>
            </Link>
          ) : (
            <Link className="you-chip" href="/account/addresses">
              <Icon name="plus" />
              <span>{t('add-address')}</span>
            </Link>
          )}
        </div>
        <Link className="btn ghost small you-edit" href="/account/settings">
          <Icon name="pen" />
          <span className="you-edit-t">{t('edit-profile')}</span>
        </Link>
      </div>
    </section>
  );
}

interface Quick {
  readonly key: 'orders' | 'lists' | 'stores' | 'credit' | 'club' | 'help';
  readonly href: string;
  readonly icon: IconName;
}

/**
 * Six round-icon buttons below the profile, each with its label always written (3 by 2 on a
 * phone): Your orders with the count of deliveries and pickups in progress, Store credit, Saved
 * lists, My stores and Help. Store credit shows while the Market's wallet is on: with the amount
 * and the word ("Credit A$12.50", never the amount alone) when the buyer can spend it, else the
 * plain words "Store credit"; with the wallet off the row has four buttons.
 */
export function YouQuickButtons() {
  const t = useTranslations('account.you');
  const locale = useLocale();
  const { orders } = useAccount();
  const { state: wallet } = useWallet();
  const { state: club } = useClub();
  // Credit the buyer can spend says its amount; credit held while the wallet is paused or frozen
  // shows the plain word, so the Store credit page (which explains why) stays one tap away now that
  // the "Your account" grid is gone.
  const spendable =
    wallet.kind === 'ok' && wallet.wallet.status === 'active' && wallet.wallet.available.amount > 0;
  // The button shows whenever the Market's wallet is on, with or without credit.
  const shown = wallet.kind === 'ok';
  const credit = spendable ? ltr(formatMoney(wallet.wallet.available, locale), locale) : null;
  // The badge counts the cards of the Your orders row that are on their way (one per store of an
  // order), so the number matches the row below it (Reza, PR 1 review).
  const going = orders.reduce(
    (n, order) => n + order.parts.filter((part) => GOING.has(part.status)).length,
    0,
  );
  const quick: readonly Quick[] = [
    { key: 'orders', href: '/account/orders', icon: 'receipt' },
    // Store credit takes the place Buy again had (john, 7 Dec); Buy again stays the row below.
    ...(shown ? [{ key: 'credit', href: '/account/credit', icon: 'card' } as const] : []),
    { key: 'lists', href: '/account/lists', icon: 'heart' },
    // Mondapac Club only while the club is on for this buyer.
    ...(club.kind === 'ok' || club.kind === 'unknown'
      ? [{ key: 'club', href: '/account/club', icon: 'gift' } as const]
      : []),
    { key: 'stores', href: '/account/stores', icon: 'store' },
    { key: 'help', href: '/help', icon: 'chat' },
  ];
  return (
    <nav className="you-quick" aria-label={t('quick')}>
      <ul>
        {quick.map((q) => (
          <li key={q.key}>
            <Link href={q.href}>
              <span className="you-ring">
                <Icon name={q.icon} />
                {q.key === 'orders' && going > 0 ? (
                  <span className="you-count" aria-hidden="true">
                    {going}
                  </span>
                ) : null}
              </span>
              <b>
                {q.key === 'credit'
                  ? credit === null
                    ? t('buttons.credit-plain')
                    : t('buttons.credit', { amount: credit })
                  : t(`buttons.${q.key}`)}
              </b>
              {q.key === 'orders' && going > 0 ? (
                <span className="sr-only">{t('in-progress-count', { count: going })}</span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
