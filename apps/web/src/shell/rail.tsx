'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useAccountCurrent, useAccountNav, useLogOut } from '../account/account-nav.ts';
import { UnreadCount, useUnreadNotices } from '../account/notices.tsx';
import { DEFAULT_LEFT_MENU, type LeftMenuLink } from '../storefront/left-menu.ts';
import { useStore } from './store-context.tsx';

/**
 * The side menu of the desktop layout (from 900px): the links an admin published in CMS › Menus ›
 * Left menu, or the usual ones. Links below the admin's "Show more" line wait behind a Show more
 * button. "Browse products" and the account part are the app's own.
 */
export function Rail({ links = DEFAULT_LEFT_MENU }: { readonly links?: readonly LeftMenuLink[] }) {
  const t = useTranslations('rail');
  const path = usePathname();
  const { browseOpen, setBrowseOpen } = useStore();
  const [open, setOpen] = useState(false);
  const above = links.filter((link) => link.more !== true);
  const below = links.filter((link) => link.more === true);
  // The page the buyer is on is never hidden behind Show more: the links stay open, with no button.
  const pinned = below.some((link) => link.href === path);
  const showMore = open || pinned;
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
      {above.map((link) => (
        <RailLink key={link.id} link={link} current={path === link.href} />
      ))}
      {below.length === 0 ? null : (
        <>
          <div id="rail-more" hidden={!showMore}>
            {below.map((link) => (
              <RailLink key={link.id} link={link} current={path === link.href} />
            ))}
          </div>
          {pinned ? null : (
            <button
              type="button"
              className="rmore"
              aria-expanded={showMore}
              aria-controls="rail-more"
              onClick={() => setOpen(!showMore)}
            >
              <Icon name={showMore ? 'up' : 'chevd'} />
              {t(showMore ? 'show-less' : 'show-more')}
            </button>
          )}
        </>
      )}
      <hr />
      <RailAccount />
    </nav>
  );
}

/**
 * One link of the left menu: a site page, or an address outside the site, which opens in a new tab
 * with no opener or referrer (as does a site page the admin asked to). The admin's label shows as
 * written; a page's own name in the buyer's language.
 */
function RailLink({ link, current }: { readonly link: LeftMenuLink; readonly current: boolean }) {
  const t = useTranslations('rail');
  const names = useTranslations();
  const content = (
    <>
      {link.icon === null ? <span className="ico" aria-hidden="true" /> : <Icon name={link.icon} />}
      <span className="rlabel">
        {link.message === undefined ? link.label : names(link.message as 'rail.home')}
      </span>
    </>
  );
  if (link.external === true || link.newTab === true) {
    return (
      <a href={link.href} target="_blank" rel="noopener noreferrer">
        {content}
        <span className="rt">
          <Icon name="external" />
        </span>
        <span className="sr-only">{t('new-tab')}</span>
      </a>
    );
  }
  return (
    <Link
      href={link.href}
      className={current ? 'cur' : undefined}
      aria-current={current ? 'page' : undefined}
    >
      {content}
    </Link>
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
