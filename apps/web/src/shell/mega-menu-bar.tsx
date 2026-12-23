'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { CategoryArt } from '../icons/category-icon.tsx';
import { Icon } from '../icons/icon.tsx';
import type { MegaItem, MegaLink, MegaMenu, MegaPanel } from '../storefront/mega-menu.ts';
import { Picture } from '../storefront/picture.tsx';
import { from } from './breakpoints.ts';
import { useStore } from './store-context.tsx';

/** A mouse resting this long on an item opens it, so crossing the bar opens nothing. */
export const HOVER_OPEN_MS = 300;
/** A mouse may leave the menu this long before a panel it opened closes. */
export const HOVER_CLOSE_MS = 300;

/** The store's `megaOpen` while "More" is open; no item id has a colon. */
const MORE = ':more';

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * The mega menu bar of the desktop layout (from 900px): a row of plain links and disclosure buttons
 * under the search row, each button with a panel that opens beside the side menu, never over it. The
 * side menu and Browse products stay usable while a panel is open. The pattern is the W3C disclosure
 * navigation: Tab goes from an open item into its panel, Escape closes and goes back to the item.
 *
 * Items that do not fit wrap to a second line the sheet clips, so the server's HTML already shows the
 * right ones at every width; once measured, those are listed under "More", whose place is always kept.
 */
export function MegaMenuBar({ menu }: { readonly menu: MegaMenu }) {
  const t = useTranslations('mega-menu');
  const pathname = usePathname();
  const { megaOpen: open, setMegaOpen } = useStore();
  const dim = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const row = useRef<HTMLUListElement>(null);
  /** Opened or kept by a click: leaving with the mouse does not close it. */
  const pinned = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const lastY = useRef(0);
  /** Opened from "More", whose rows go away: the focus moves into the panel. */
  const focusPanel = useRef(false);
  /** How many items fit on the line; null until measured. */
  const [fit, setFit] = useState<number | null>(null);
  /** Where a narrow panel starts, from the header's start edge. */
  const [start, setStart] = useState(0);
  /** The panels opened so far: their pictures load with the first opening. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());

  const visible = fit ?? menu.items.length;
  const rest = menu.items.slice(visible);

  const stopTimer = () => window.clearTimeout(timer.current);
  const triggerOf = useCallback(
    (id: string) => nav.current?.querySelector<HTMLElement>(`[data-mega="${id}"]`) ?? null,
    [],
  );
  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    pinned.current = false;
    setMegaOpen(null);
  }, [setMegaOpen]);

  const show = (id: string, keep: boolean, at = triggerOf(id)) => {
    stopTimer();
    pinned.current = keep;
    const bar = nav.current?.getBoundingClientRect();
    const box = at?.getBoundingClientRect();
    if (bar && box && nav.current) {
      const rtl = getComputedStyle(nav.current).direction === 'rtl';
      setStart(Math.max(0, Math.round(rtl ? bar.right - box.right : box.left - bar.left)));
    }
    setSeen((current) => (current.has(id) ? current : new Set(current).add(id)));
    setMegaOpen(id);
  };

  // ---- the items that fit -------------------------------------------------------------------
  useIsomorphicLayoutEffect(() => {
    const list = row.current;
    const bar = nav.current;
    if (list === null || bar === null) return;
    const measure = () => {
      list.style.maxWidth = '';
      const items = [...list.children] as HTMLElement[];
      const top = items[0]?.offsetTop ?? 0;
      const wrapped = items.findIndex((item) => item.offsetTop > top);
      const count = wrapped === -1 ? items.length : wrapped;
      if (count > 0 && count < items.length) {
        // The list ends at its last item, so "More" stands right after it.
        const edges = items.slice(0, count).map((item) => item.getBoundingClientRect());
        const width =
          Math.max(...edges.map((e) => e.right)) - Math.min(...edges.map((e) => e.left));
        list.style.maxWidth = `${Math.ceil(width)}px`;
      }
      setFit(count);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // The bar for the window's width, the items for a font that arrives or a larger text size.
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    for (const item of list.children) observer.observe(item);
    return () => observer.disconnect();
  }, []);

  // ---- closing ------------------------------------------------------------------------------
  useEffect(() => close, [close]);
  useEffect(close, [pathname, close]);

  useEffect(() => {
    if (open === null) return;
    const outside = (event: Event) => {
      // The dim layer closes on its own click: gone before that, a touch would click what is under it.
      if (event.target === dim.current) return;
      if (event.target instanceof Node && !nav.current?.contains(event.target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const active = document.activeElement;
      const own = active === null || active === document.body || nav.current?.contains(active);
      close();
      if (!own) return;
      const back = triggerOf(open);
      // An item listed under "More" has no button on the bar.
      const target =
        back === null || getComputedStyle(back).visibility === 'hidden' ? triggerOf(MORE) : back;
      target?.focus({ preventScroll: true });
    };
    const desktop =
      typeof window.matchMedia === 'function' ? window.matchMedia(from('desktop')) : null;
    const onWidth = () => {
      if (desktop?.matches === false) close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', onKey);
    desktop?.addEventListener('change', onWidth);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', onKey);
      desktop?.removeEventListener('change', onWidth);
    };
  }, [open, close, triggerOf]);

  useEffect(() => {
    if (open === null || !focusPanel.current) return;
    focusPanel.current = false;
    document.getElementById(panelId(open))?.focus({ preventScroll: true });
  }, [open]);

  // ---- mouse --------------------------------------------------------------------------------
  /** Rests on an item: opens its panel, or closes another's when the item is a plain link. */
  const settle = (id: string, opens: boolean) => {
    stopTimer();
    if (pinned.current || open === id || (!opens && open === null)) return;
    timer.current = window.setTimeout(() => {
      // Never over the suggestions of a buyer who is typing in the search box.
      if (document.activeElement?.closest('[role="search"]')) return;
      if (opens) show(id, false);
      else close();
    }, HOVER_OPEN_MS);
  };
  const hover = (id: string, opens: boolean) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      lastY.current = event.clientY;
      settle(id, opens);
    },
    onPointerMove: (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      // On the way down to the open panel, possibly across a neighbour: not a rest.
      if (open !== null && event.clientY > lastY.current) settle(id, opens);
      lastY.current = event.clientY;
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') stopTimer();
    },
  });
  const toggle = (id: string) => {
    if (open === id && pinned.current) close();
    else show(id, true);
  };

  const button = (id: string, label: ReactNode) => (
    <button
      type="button"
      className="mm-item"
      data-mega={id}
      aria-expanded={open === id}
      data-within={id === MORE && rest.some((item) => item.id === open) ? '' : undefined}
      aria-controls={panelId(id)}
      onClick={() => toggle(id)}
      {...hover(id, true)}
    >
      {label}
      <Icon name="chevd" />
    </button>
  );
  const style = { '--mm-start': `${start}px` } as CSSProperties;

  return (
    <>
      <nav
        className="mm"
        aria-label={t('label')}
        ref={nav}
        style={style}
        onPointerEnter={(event) => {
          // Back from outside before the panel closed.
          if (event.pointerType === 'mouse') stopTimer();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== 'mouse') return;
          stopTimer();
          if (open !== null && !pinned.current)
            timer.current = window.setTimeout(close, HOVER_CLOSE_MS);
        }}
        onClick={(event: MouseEvent) => {
          // A chosen link closes the panel, also one to the page on screen.
          if (event.target instanceof Element && event.target.closest('a')) close();
        }}
      >
        <ul className="mm-row" ref={row}>
          {menu.items.map((item, index) => (
            <li key={item.id} data-rest={index >= visible ? '' : undefined}>
              {item.panel === null ? (
                <MenuLink
                  className="mm-item"
                  link={{ id: item.id, label: item.label, ...item.link! }}
                  current={item.link!.href === pathname}
                  {...hover(item.id, false)}
                >
                  {item.label}
                </MenuLink>
              ) : (
                <>
                  {button(item.id, item.label)}
                  <Panel
                    item={item}
                    panel={item.panel}
                    open={open === item.id}
                    pictures={seen.has(item.id)}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="mm-more" data-on={rest.length > 0 ? '' : undefined}>
          {button(MORE, t('more'))}
          <div className="mm-panel mm-narrow" id={panelId(MORE)} hidden={open !== MORE}>
            <ul className="mm-links">
              {rest.map((item) => (
                <li key={item.id}>
                  {item.panel === null ? (
                    <MenuLink link={{ id: item.id, label: item.label, ...item.link! }}>
                      {item.label}
                    </MenuLink>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        focusPanel.current = true;
                        show(item.id, true, triggerOf(MORE));
                      }}
                    >
                      {item.label}
                      <Icon name="chevr" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </nav>
      <div className="mm-dim" ref={dim} hidden={open === null} onClick={close} />
    </>
  );
}

const panelId = (id: string): string => (id === MORE ? 'mega-more' : `mega-${id}`);

/** A link of the menu; its label is plain text. */
export function MenuLink({
  link,
  current = false,
  children,
  ...rest
}: {
  readonly link: Omit<MegaLink, 'label'> & { readonly label?: string };
  readonly current?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
  readonly onPointerEnter?: (event: PointerEvent) => void;
  readonly onPointerMove?: (event: PointerEvent) => void;
  readonly onPointerLeave?: (event: PointerEvent) => void;
}) {
  const tab = link.newTab ? { target: '_blank' } : {};
  if (link.external)
    return (
      <a {...rest} href={link.href} rel="noopener noreferrer" {...tab}>
        {children}
      </a>
    );
  // Not prefetched: a panel shows up to 50 links at once.
  return (
    <Link
      {...rest}
      href={link.href}
      prefetch={false}
      aria-current={current ? 'page' : undefined}
      {...tab}
      {...(link.newTab ? { rel: 'noopener noreferrer' } : {})}
    >
      {children}
    </Link>
  );
}

function Links({
  links,
  labelledBy,
}: {
  readonly links: readonly MegaLink[];
  readonly labelledBy?: string;
}) {
  return (
    <ul className="mm-links" aria-labelledby={labelledBy}>
      {links.map((link) => (
        <li key={link.id}>
          <MenuLink link={link}>
            <span className="mm-label">{link.label}</span>
          </MenuLink>
        </li>
      ))}
    </ul>
  );
}

/** The panel of one item. Closed it is hidden but in the page's HTML, so its links can be followed. */
function Panel({
  item,
  panel,
  open,
  pictures,
}: {
  readonly item: MegaItem;
  readonly panel: MegaPanel;
  readonly open: boolean;
  readonly pictures: boolean;
}) {
  const t = useTranslations('mega-menu');
  const id = panelId(item.id);
  const all =
    item.link === null ? null : (
      <MenuLink className="mm-all" link={{ id: item.id, ...item.link }}>
        {t.rich('see-all', {
          name: item.label,
          sr: (chunks) => <span className="sr-only">{chunks}</span>,
        })}
      </MenuLink>
    );
  if (panel.kind === 'list')
    return (
      <div className="mm-panel mm-narrow" id={id} hidden={!open} tabIndex={-1}>
        <Links links={panel.links} />
        {all}
      </div>
    );
  return (
    <div className="mm-panel mm-wide" id={id} hidden={!open} tabIndex={-1}>
      <div className="mm-in">
        <div className="mm-head">
          <h2>{item.label}</h2>
          {all}
        </div>
        {panel.kind === 'tiles' ? (
          <ul className="mm-tiles">
            {panel.tiles.map((tile) => (
              <li key={tile.id}>
                <MenuLink link={tile}>
                  <span className="mm-pic">
                    {tile.picture === null ? (
                      <CategoryArt code={tile.href.split('/').at(-1) ?? ''} />
                    ) : pictures ? (
                      <Picture
                        set={tile.picture.set}
                        src={tile.picture.src}
                        alt={tile.picture.alt}
                        decoding="async"
                      />
                    ) : null}
                  </span>
                  <span className="mm-label">{tile.label}</span>
                </MenuLink>
              </li>
            ))}
          </ul>
        ) : (
          <div className="mm-cols" data-banner={panel.banner === null ? undefined : ''}>
            {panel.columns.map((column) => (
              <div className="mm-col" key={column.id}>
                <h3 id={`${id}-${column.id}`}>
                  {column.href === null ? (
                    column.title
                  ) : (
                    <Link href={column.href} prefetch={false}>
                      {column.title}
                    </Link>
                  )}
                </h3>
                <Links links={column.links} labelledBy={`${id}-${column.id}`} />
              </div>
            ))}
            {panel.banner === null ? null : (
              <MenuLink className="mm-banner" link={panel.banner}>
                <span className="mm-pic">
                  {pictures ? (
                    <Picture
                      set={panel.banner.picture.set}
                      src={panel.banner.picture.src}
                      alt={panel.banner.picture.alt}
                      decoding="async"
                    />
                  ) : null}
                </span>
                <span className="mm-words">
                  <b>{panel.banner.title}</b>
                  {panel.banner.text === null ? null : <span>{panel.banner.text}</span>}
                  <span className="mm-go">{panel.banner.label}</span>
                </span>
              </MenuLink>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
