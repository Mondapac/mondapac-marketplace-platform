'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { CategoryArt } from '../icons/category-icon.tsx';
import { lowerInSentence } from '../i18n/locale.ts';
import { Icon } from '../icons/icon.tsx';
import {
  DEFAULT_BROWSE_SHORTCUTS,
  DEFAULT_LEFT_MENU,
  phoneLinksOf,
  type LeftMenuLink,
} from '../storefront/left-menu.ts';
import type { Category } from '../storefront/types.ts';
import { useStore } from './store-context.tsx';
import { categoryHref } from '../storefront/links.ts';

/**
 * "Browse products": a 360px panel that slides over the page, two levels deep. On top the shortcuts
 * of CMS › Menus › Browse menu (or the usual ones), then the categories. On phones and tablets, where
 * there is no side menu, the left menu's links end it ("More from Mondapac", hidden from 900px by
 * CSS), less what the drawer or the bottom bar already shows.
 */
export function BrowsePanel({
  categories,
  shortcuts = DEFAULT_BROWSE_SHORTCUTS,
  links = DEFAULT_LEFT_MENU,
}: {
  readonly categories: readonly Category[];
  readonly shortcuts?: readonly LeftMenuLink[] | undefined;
  readonly links?: readonly LeftMenuLink[] | undefined;
}) {
  const t = useTranslations('browse');
  const locale = useLocale();
  const { browseOpen, setBrowseOpen } = useStore();
  const [current, setCurrent] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const category = categories.find((c) => c.code === current);

  useEffect(() => {
    if (!browseOpen) return;
    opener.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBrowseOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      setCurrent(null);
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, [browseOpen, setBrowseOpen]);

  useEffect(() => {
    if (browseOpen)
      panel.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [current, browseOpen]);

  const close = () => setBrowseOpen(false);
  const phoneLinks = phoneLinksOf(links, [
    ...shortcuts.map((link) => link.href),
    ...categories.map((c) => categoryHref(c.code)),
  ]);
  const closeButton = (
    <button className="iconbtn" type="button" aria-label={t('close')} onClick={close}>
      <Icon name="close" />
    </button>
  );

  return (
    <div className={browseOpen ? 'pwrap open' : 'pwrap'}>
      <div className="scrim" onClick={close} />
      <div
        className="panel"
        id="browse-panel"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={category ? category.name : t('title')}
        inert={!browseOpen}
      >
        {category ? (
          <>
            <div className="phd">
              <button
                className="iconbtn bk"
                type="button"
                aria-label={t('back')}
                onClick={() => setCurrent(null)}
              >
                <Icon name="chevl" />
              </button>
              <h2>{category.name}</h2>
              {closeButton}
            </div>
            <div className="pb">
              <Link className="prow sub all" href={categoryHref(category.code)} onClick={close}>
                {t('see-all', { name: lowerInSentence(category.name, locale) })}
                <span className="rt">
                  <Icon name="chevr" />
                </span>
              </Link>
              {category.children.map((child) => (
                <Link
                  key={child.code}
                  className="prow sub"
                  href={categoryHref(child.code)}
                  onClick={close}
                >
                  {child.name}
                  <span className="rt">
                    <Icon name="chevr" />
                  </span>
                </Link>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="phd">
              <h2>{t('title')}</h2>
              {closeButton}
            </div>
            <div className="pb">
              {shortcuts.length === 0 ? null : (
                <>
                  <div className="pl">{t('popular')}</div>
                  <div className="pchips">
                    {shortcuts.map((link) => (
                      <MenuLink key={link.id} link={link} onClick={close} />
                    ))}
                  </div>
                </>
              )}
              <div className="pl">{t('by-category')}</div>
              {categories.map((c) => (
                <button
                  key={c.code}
                  className="prow"
                  type="button"
                  onClick={() => setCurrent(c.code)}
                >
                  <span className="tl">
                    <CategoryArt code={c.code} />
                  </span>
                  {c.name}
                  <span className="rt">
                    <Icon name="chevr" />
                  </span>
                </button>
              ))}
              {phoneLinks.length === 0 ? null : (
                <div className="pmore">
                  <div className="pl" id="browse-more">
                    {t('more-from')}
                  </div>
                  <ul aria-labelledby="browse-more">
                    {phoneLinks.map((link) => (
                      <li key={link.id}>
                        <MenuLink link={link} className="prow plink" onClick={close} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A shortcut or a left menu link: a site page, or an address outside the site, which opens in a new
 * tab with no opener or referrer (as does a site page the admin asked to). The admin's label shows as
 * written; a page's own name in the buyer's language.
 */
function MenuLink({
  link,
  className,
  onClick,
}: {
  readonly link: LeftMenuLink;
  readonly className?: string;
  readonly onClick: () => void;
}) {
  const rail = useTranslations('rail');
  const names = useTranslations();
  const content = (
    <>
      {link.icon !== null ? (
        <Icon name={link.icon} />
      ) : className === undefined ? null : (
        // A row keeps the icon's space so its labels line up; a chip draws none.
        <span className="ico" aria-hidden="true" />
      )}
      <span className="mlabel">
        {link.message === undefined ? link.label : names(link.message as 'rail.home')}
      </span>
    </>
  );
  if (link.external === true || link.newTab === true) {
    return (
      <a
        className={className}
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onClick}
      >
        {content}
        <span className="rt">
          <Icon name="external" />
        </span>
        <span className="sr-only">{rail('new-tab')}</span>
      </a>
    );
  }
  return (
    <Link className={className} href={link.href} onClick={onClick}>
      {content}
    </Link>
  );
}
