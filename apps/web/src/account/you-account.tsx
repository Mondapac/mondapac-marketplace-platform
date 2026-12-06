'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatMoney } from '../format/money.ts';
import { ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import type { IconName } from '../icons/icon-paths.tsx';
import { useLogOut } from './account-nav.ts';
import { useAccount } from './account-state.tsx';
import { useWallet } from './wallet-api.ts';

interface Tile {
  readonly key: 'profile' | 'addresses' | 'credit' | 'emails' | 'look' | 'help';
  readonly href: string;
  readonly icon: IconName;
  /** A short second line (a count, the credit), else none. */
  readonly note?: string;
}

/**
 * The "Your account" grid at the foot of the account home ("You" hub, option D; PR 3): one icon
 * tile per part of the account, 3 across at 900px and wider, 2 on a tablet and 1 on a phone.
 * Store credit shows while the Market's wallet is on (its tile says what the buyer can spend, or
 * that the credit cannot be used right now while the wallet is paused or frozen);
 * off, or in the sample store, the grid has five tiles. Below 900px Log out follows the grid (the
 * rail has it at 900px and wider), in place of the menu list the home had before.
 */
export function YouAccount() {
  const t = useTranslations('account.you.account');
  const tAccount = useTranslations('account');
  const locale = useLocale();
  const logOut = useLogOut();
  const { addresses } = useAccount();
  const { state: wallet } = useWallet();
  const credit: Tile | null =
    wallet.kind === 'ok'
      ? {
          key: 'credit',
          href: '/account/credit',
          icon: 'card',
          // A paused or frozen wallet keeps the credit but it cannot be spent: the tile says so
          // instead of "A$X to spend" (the Store credit page explains why).
          note:
            wallet.wallet.available.amount <= 0
              ? t('credit-none')
              : wallet.wallet.status === 'active'
                ? t('credit-note', {
                    amount: ltr(formatMoney(wallet.wallet.available, locale), locale),
                  })
                : t('credit-unusable'),
        }
      : null;
  const tiles: readonly Tile[] = [
    { key: 'profile', href: '/account/settings#settings-profile', icon: 'user' },
    {
      key: 'addresses',
      href: '/account/addresses',
      icon: 'pin',
      note: tAccount('overview.addresses-count', { count: addresses.length }),
    },
    ...(credit === null ? [] : [credit]),
    { key: 'emails', href: '/account/settings#settings-emails', icon: 'mail' },
    { key: 'look', href: '/account/settings#settings-look', icon: 'gear' },
    { key: 'help', href: '/help', icon: 'chat' },
  ];
  return (
    <section className="you-acct" aria-labelledby="you-acct-h">
      <h2 id="you-acct-h">{t('title')}</h2>
      <ul>
        {tiles.map((tile) => (
          <li key={tile.key}>
            <Link href={tile.href}>
              <span className="you-acct-i" aria-hidden="true">
                <Icon name={tile.icon} />
              </span>
              <span className="you-acct-t">
                <b>{t(tile.key)}</b>
                {tile.note === undefined ? null : <small>{tile.note}</small>}
              </span>
              <Icon name="chevr" />
            </Link>
          </li>
        ))}
      </ul>
      <button type="button" className="you-out" onClick={logOut}>
        <Icon name="out" />
        <span>{tAccount('log-out')}</span>
      </button>
    </section>
  );
}
