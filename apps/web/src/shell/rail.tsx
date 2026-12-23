'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '../icons/icon.tsx';
import { useAccountCurrent, useAccountNav, useLogOut } from '../account/account-nav.ts';
import { UnreadCount, useUnreadNotices } from '../account/notices.tsx';
import { DEFAULT_LEFT_MENU, type LeftMenuLink } from '../storefront/left-menu.ts';
import { useStore } from './store-context.tsx';

/**
 * The side menu of the desktop layout (from 900px): the links an admin approved in CMS › Menus ›
 * Left menu, or the usual ones. "Browse products" and the account part are the app's own.
 */
export function Rail({ links = DEFAULT_LEFT_MENU }: { readonly links?: readonly LeftMenuLink[] }) {
  const t = useTranslations('rail');
  const names = useTranslations();
  const path = usePathname();
  const { browseOpen, setBrowseOpen } = useStore();
  return (
    <nav className="rail" aria-label={t('label')}>
      <button
        type="button"
        id="browse"
        className={browseOpen || path.startsWith('/c/') ? 'cta on' : 'cta'}
        aria-haspopup="dialog"
        aria-expanded={browseOpen}
        aria-controls="browse-panel"
        onClick={() => setBrowseOpen(!browseOpen)}
      >
        <Icon name="grid" />
        {t('browse')}
        <span className="rt">
          <Icon name="chevr" />
        </span>
      </button>
      {links.map((link) => (
        <Link
          key={link.id}
          href={link.href}
          className={path === link.href ? 'cur' : undefined}
          aria-current={path === link.href ? 'page' : undefined}
        >
          {link.icon === null ? (
            <span className="ico" aria-hidden="true" />
          ) : (
            <Icon name={link.icon} />
          )}
          <span className="rlabel">
            {link.message === undefined ? link.label : names(link.message as 'rail.home')}
          </span>
        </Link>
      ))}
      <hr />
      <RailAccount />
    </nav>
  );
}

/**
 * The account part of the rail, the only account navigation on the desktop layout. Signed out:
 * one "My Account" row that opens the log-in dialog. Signed in: the customer's name as the heading ("My Account" when
 * the name is empty) with the ringed avatar, the account pages and Log out.
 */
function RailAccount() {
  const t = useTranslations('account');
  const { customer, setLoginOpen } = useStore();
  const current = useAccountCurrent();
  const nav = useAccountNav();
  const unread = useUnreadNotices();
  const logOut = useLogOut();
  const name = customer?.fullName.trim() ?? '';
  if (!customer)
    return (
      <button type="button" aria-haspopup="dialog" onClick={() => setLoginOpen(true)}>
        <Icon name="user" />
        {t('my-account')}
      </button>
    );
  return (
    <>
      <h3 className="rah">
        <span className="rau in" aria-hidden="true">
          <Icon name="user" />
        </span>
        <span className="rname" title={name || undefined}>
          {name || t('my-account')}
          {name ? <span className="sr-only"> ({t('my-account')})</span> : null}
        </span>
      </h3>
      {nav.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          className={current === link.href ? 'cur' : undefined}
          aria-current={current === link.href ? 'page' : undefined}
        >
          <Icon name={link.icon} />
          {t(`nav.${link.key}`)}
          {link.key === 'notifications' ? <UnreadCount count={unread} /> : null}
        </Link>
      ))}
      <button type="button" className="rout" onClick={logOut}>
        <Icon name="out" />
        {t('log-out')}
      </button>
    </>
  );
}
