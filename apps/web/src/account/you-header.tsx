'use client';

import { useLocale, useTranslations } from 'next-intl';
import { isolate } from '../i18n/bidi.ts';
import Link from 'next/link';
import { Icon } from '../icons/icon.tsx';
import type { IconName } from '../icons/icon-paths.tsx';
import { useAccount } from './account-state.tsx';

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
  readonly key: 'orders' | 'buy-again' | 'lists' | 'stores' | 'help';
  readonly href: string;
  readonly icon: IconName;
}

/**
 * Six round-icon buttons below the profile, each with its label always written (3 by 2 on a
 * phone): Your orders with the count of orders in progress, Buy again (delivered orders until the
 * Buy again row of PR 2), Saved lists, My stores and Help. The Credit button comes with the wallet
 * read (PR 3); without it the row has five buttons.
 */
export function YouQuickButtons() {
  const t = useTranslations('account.you');
  const { orders } = useAccount();
  const going = orders.filter((o) => o.status === 'in-progress').length;
  const quick: readonly Quick[] = [
    { key: 'orders', href: '/account/orders', icon: 'receipt' },
    { key: 'buy-again', href: '/account/orders?status=delivered', icon: 'repeat' },
    { key: 'lists', href: '/account/lists', icon: 'heart' },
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
              <b>{t(`buttons.${q.key}`)}</b>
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
