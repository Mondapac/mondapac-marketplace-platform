'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { CategoryArt } from '../icons/category-icon.tsx';
import { Icon } from '../icons/icon.tsx';
import type { MegaItem, MegaMenu, MegaPanel } from '../storefront/mega-menu.ts';
import { Picture } from '../storefront/picture.tsx';
import { from } from './breakpoints.ts';
import { MenuLink } from './mega-menu-bar.tsx';
import { useStore } from './store-context.tsx';

/** The id of the drawer, named by the header's Menu button. */
export const MEGA_DRAWER_ID = 'mega-drawer';

/**
 * The mega menu of the phone and tablet layout (under 900px): the header's Menu button opens it, a
 * drawer from the same side as Browse products and two levels deep like it. An item without a panel
 * is a plain link; an item with one opens its second level, where columns fold and the banner comes
 * last. The drawer ends with a row that opens Browse products, which never changes with the mega menu.
 * Its open state is the store's `megaDrawerOpen`, so only one drawer is open at a time.
 */
export function MegaMenuDrawer({ menu }: { readonly menu: MegaMenu }) {
  const t = useTranslations('mega-menu');
  const pathname = usePathname();
  const { megaDrawerOpen: open, setMegaDrawerOpen, browseOpen, setBrowseOpen } = useStore();
  const [mounted, setMounted] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  /** The item whose second level was left with Back: its row takes the focus again. */
  const back = useRef<string | null>(null);
  /** The drawer handed over to Browse products: when Browse closes, the focus returns to Menu. */
  const handedOver = useRef(false);
  const item = menu.items.find((entry) => entry.id === current && entry.panel !== null);

  useEffect(() => setMounted(true), []);
  // No drawer without a menu: a page without one never leaves the page behind inert.
  useEffect(() => () => setMegaDrawerOpen(false), [setMegaDrawerOpen]);
  useEffect(() => setMegaDrawerOpen(false), [pathname, setMegaDrawerOpen]);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMegaDrawerOpen(false);
    };
    // A tablet turned to the desktop width has the bar: the drawer closes.
    const desktop =
      typeof window.matchMedia === 'function' ? window.matchMedia(from('desktop')) : null;
    const onWidth = () => {
      if (desktop?.matches) setMegaDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    desktop?.addEventListener('change', onWidth);
    return () => {
      document.removeEventListener('keydown', onKey);
      desktop?.removeEventListener('change', onWidth);
      setCurrent(null);
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, [open, setMegaDrawerOpen]);

  // The first button of each level takes the focus (Close, or Back on the second level); after Back,
  // the row that opened the level.
  useEffect(() => {
    if (!open) return;
    const left = back.current;
    const row = [...(panel.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])].find(
      (button) => button.dataset.item === left,
    );
    back.current = null;
    (row ?? panel.current?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, [open, current]);

  // Browse products opened from the last row: its opener was a row of this closed drawer, so when
  // Browse closes the focus goes back to the Menu button (the page is no longer inert by then).
  useEffect(() => {
    if (browseOpen || !handedOver.current) return;
    handedOver.current = false;
    document
      .querySelector<HTMLElement>(`[aria-controls="${MEGA_DRAWER_ID}"]`)
      ?.focus({ preventScroll: true });
  }, [browseOpen]);

  const close = () => setMegaDrawerOpen(false);
  const closeButton = (
    <button className="iconbtn" type="button" aria-label={t('close')} onClick={close}>
      <Icon name="close" />
    </button>
  );
  const onClick = (event: MouseEvent) => {
    // A chosen link closes the drawer, also one to the page on screen.
    if (event.target instanceof Element && event.target.closest('a')) close();
  };

  if (!mounted) return null;
  return createPortal(
    <div className={open ? 'pwrap mm-drawer open' : 'pwrap mm-drawer'}>
      <div className="scrim" onClick={close} />
      <div
        className="panel"
        id={MEGA_DRAWER_ID}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={item ? item.label : t('menu')}
        inert={!open}
        onClick={onClick}
      >
        {item ? (
          <>
            <div className="phd">
              <button
                className="iconbtn bk"
                type="button"
                aria-label={t('back')}
                onClick={() => {
                  back.current = item.id;
                  setCurrent(null);
                }}
              >
                <Icon name="chevl" />
              </button>
              <h2>{item.label}</h2>
              {closeButton}
            </div>
            {/* A node per level, so the second level always starts at its top. */}
            <div className="pb" key={item.id}>
              <Level item={item} panel={item.panel!} />
            </div>
          </>
        ) : (
          <>
            <div className="phd">
              <h2>{t('menu')}</h2>
              {closeButton}
            </div>
            <div className="pb" key=":top">
              <ul className="mm-rows">
                {menu.items.map((entry) => (
                  <li key={entry.id}>
                    {entry.panel === null ? (
                      <MenuLink
                        className="prow sub"
                        link={{ id: entry.id, label: entry.label, ...entry.link! }}
                        current={entry.link!.href === pathname}
                      >
                        {entry.label}
                      </MenuLink>
                    ) : (
                      <button
                        className="prow sub"
                        type="button"
                        data-item={entry.id}
                        onClick={() => setCurrent(entry.id)}
                      >
                        {entry.label}
                        <span className="rt">
                          <Icon name="chevr" />
                        </span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <button
                className="prow sub mm-browse"
                type="button"
                onClick={() => {
                  handedOver.current = true;
                  close();
                  setBrowseOpen(true);
                }}
              >
                <Icon name="grid" />
                {t('browse')}
                <span className="rt">
                  <Icon name="chevr" />
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The second level: what the item's panel holds, one column under the other. */
function Level({ item, panel }: { readonly item: MegaItem; readonly panel: MegaPanel }) {
  const t = useTranslations('mega-menu');
  // The first column starts open, the others folded.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set(panel.kind === 'columns' ? panel.columns.slice(0, 1).map((c) => c.id) : []),
  );
  const toggle = (id: string) =>
    setUnfolded((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const base = `mega-drawer-${item.id}`;

  return (
    <>
      {item.link === null ? null : (
        <MenuLink className="prow sub all" link={{ id: item.id, ...item.link }}>
          {t.rich('see-all', {
            name: item.label,
            sr: (chunks) => <span className="sr-only">{chunks}</span>,
          })}
        </MenuLink>
      )}
      {panel.kind === 'list' ? (
        <ul className="mm-rows">
          {panel.links.map((link) => (
            <li key={link.id}>
              <MenuLink className="prow sub" link={link}>
                {link.label}
              </MenuLink>
            </li>
          ))}
        </ul>
      ) : panel.kind === 'tiles' ? (
        <ul className="mm-rows">
          {panel.tiles.map((tile) => (
            <li key={tile.id}>
              <MenuLink className="prow" link={tile}>
                <span className="tl">
                  {tile.picture === null ? (
                    <CategoryArt code={tile.href.split('/').at(-1) ?? ''} />
                  ) : (
                    <Picture
                      set={tile.picture.set}
                      src={tile.picture.src}
                      alt={tile.picture.alt}
                      decoding="async"
                    />
                  )}
                </span>
                {tile.label}
              </MenuLink>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {panel.columns.map((column) => {
            const open = unfolded.has(column.id);
            const id = `${base}-${column.id}`;
            return (
              <section className="mm-fold" key={column.id}>
                <h3>
                  <button
                    className="prow sub"
                    type="button"
                    aria-expanded={open}
                    aria-controls={id}
                    onClick={() => toggle(column.id)}
                  >
                    {column.title}
                    <span className="rt">
                      <Icon name="chevd" />
                    </span>
                  </button>
                </h3>
                <ul className="mm-rows" id={id} hidden={!open}>
                  {column.href === null ? null : (
                    <li>
                      <MenuLink
                        className="prow sub all"
                        link={{
                          id: column.id,
                          label: column.title,
                          href: column.href,
                          external: false,
                          newTab: false,
                        }}
                      >
                        {t.rich('see-all', {
                          name: column.title,
                          sr: (chunks) => <span className="sr-only">{chunks}</span>,
                        })}
                      </MenuLink>
                    </li>
                  )}
                  {column.links.map((link) => (
                    <li key={link.id}>
                      <MenuLink className="prow sub" link={link}>
                        {link.label}
                      </MenuLink>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {panel.banner === null ? null : (
            <MenuLink className="mm-banner mm-drawer-banner" link={panel.banner}>
              <span className="mm-pic">
                <Picture
                  set={panel.banner.picture.set}
                  src={panel.banner.picture.src}
                  alt={panel.banner.picture.alt}
                  decoding="async"
                />
              </span>
              <span className="mm-words">
                <b>{panel.banner.title}</b>
                {panel.banner.text === null ? null : <span>{panel.banner.text}</span>}
                <span className="mm-go">{panel.banner.label}</span>
              </span>
            </MenuLink>
          )}
        </>
      )}
    </>
  );
}
