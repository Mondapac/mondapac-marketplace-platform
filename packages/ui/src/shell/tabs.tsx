'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useHelpTab } from '../help/help-context.tsx';
import { Icon, type IconName } from '../icon/icon.tsx';
import { useKitWords } from '../words/kit-words.tsx';

export interface TabItem {
  readonly id: string;
  readonly label: string;
  /** A longer explanation of the tab, as a pointer hint. */
  readonly title?: string;
  /** A link tab (a page of its own). Without it the tab is a button and calls `onSelect`. */
  readonly href?: string;
  /** `critical` draws the label in the danger colour (an Overdue count); the text still says it. */
  readonly tone?: 'critical';
  /** The tab's name in the Help text, when it is not its label (a count in the label, say). While this tab is active the Help panel shows that tab's part. */
  readonly help?: string;
  /** A small icon after the label (a lock on a private tab). Decorative: the label names the tab. */
  readonly icon?: IconName;
  /** Words added to the tab's name for screen readers only (", private" beside a lock icon). */
  readonly srHint?: string;
  /**
   * A mark after the label: `dirty` is a dot for unsaved changes, `errors` a red count of the
   * mistakes found in the tab. Drawn only: say it to screen readers with `srHint`.
   */
  readonly mark?: { readonly kind: 'dirty' } | { readonly kind: 'errors'; readonly count: number };
}

export interface TabsProps {
  /** Name of the tab row landmark. */
  readonly label: string;
  readonly items: readonly TabItem[];
  readonly activeId: string;
  /** Button tabs only: the tab the user picked. */
  readonly onSelect?: (id: string) => void;
  /**
   * Button tabs that switch one panel on the same page: the ARIA tabs pattern (tablist, tab with
   * aria-selected and aria-controls, arrow keys, Home and End). The panel takes this id, the
   * `tabpanel` role and `aria-labelledby={tabIdOf(panelId, activeId)}`.
   */
  readonly panelId?: string;
}

/** The id of one tab of a `panelId` tab row, for the panel's aria-labelledby. */
export const tabIdOf = (panelId: string, id: string): string => `${panelId}-tab-${id}`;

// The hit area reaches 0.5 rem past each side (half the narrowest gap), so a short label ("All")
// still has a wide target without a minimum width that would widen its gap to its neighbours.
const BASE =
  "relative flex min-h-12 shrink-0 items-center justify-center whitespace-nowrap border-b-2 px-1 before:absolute before:inset-y-0 before:-inset-x-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-focus";

/** The drawn mark of a tab (see `TabItem.mark`). */
function TabMark({ mark }: { readonly mark: TabItem['mark'] }) {
  if (mark === undefined) return null;
  if (mark.kind === 'dirty') {
    return <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />;
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex min-w-5 items-center justify-center rounded-full bg-critical-bg px-1.5 text-xs font-semibold text-critical-fg"
    >
      {mark.count}
    </span>
  );
}
const ACTIVE = `${BASE} border-accent font-medium text-fg`;
const IDLE = `${BASE} border-transparent text-fg-muted hover:text-fg`;

/**
 * The one tab row of both panels. It stays one line and scrolls sideways when the tabs do not
 * fit; a fade on the cut edge shows there is more, round arrow buttons appear only on the side
 * that has hidden tabs (not tab stops: keyboard users use the arrow keys or Tab), and the current
 * tab is centred in the row.
 * A link tab marks the current page with aria-current; a button tab is a toggle (aria-pressed).
 */
export function Tabs({ label, items, activeId, onSelect, panelId }: TabsProps) {
  // A div (tablist) or a nav: one ref type serves both.
  const row = useRef<HTMLDivElement>(null);
  const aria = panelId !== undefined && items.every((item) => item.href === undefined);
  useHelpTab(items.find((item) => item.id === activeId)?.help);

  // Arrow keys move between tabs (and select, as the panel is on the same page); Home and End
  // go to the first and last.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!aria || panelId === undefined) return;
    const index = items.findIndex((item) => item.id === activeId);
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const step = (forward: boolean) => (forward !== rtl ? 1 : -1);
    let next: number;
    if (event.key === 'ArrowRight') next = index + step(true);
    else if (event.key === 'ArrowLeft') next = index + step(false);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[(next + items.length) % items.length];
    if (target === undefined) return;
    onSelect?.(target.id);
    document.getElementById(tabIdOf(panelId, target.id))?.focus();
  };
  // The labels too: a count that arrives later widens the tabs and moves the current one.
  const labels = items.map((item) => item.label).join('\n');
  // Where the row was left after the last centring, and for which tab: a row the user has scrolled
  // since then stays where they put it.
  const centred = useRef<{ readonly id: string; readonly at: number } | null>(null);
  const [fade, setFade] = useState({ start: false, end: false, rtl: false });

  useEffect(() => {
    const element = row.current;
    if (element === null) return;
    const update = () => {
      // scrollLeft is negative in a right-to-left page, so compare magnitudes.
      const left = Math.abs(element.scrollLeft);
      const rest = element.scrollWidth - element.clientWidth - left;
      setFade({
        start: left > 1,
        end: rest > 1,
        rtl: getComputedStyle(element).direction === 'rtl',
      });
    };
    // Centre the current tab in the row, so a tab at the edge is not left under the fade. Only the
    // row scrolls (never the page). Older engines (and jsdom) lack scrollBy; the row still scrolls.
    const current = element.querySelector<HTMLElement>(
      '[aria-current="page"], [aria-pressed="true"], [aria-selected="true"]',
    );
    const last = centred.current;
    const movedByUser =
      last !== null && last.id === activeId && Math.abs(element.scrollLeft - last.at) > 1;
    if (current !== null && !movedByUser && typeof element.scrollBy === 'function') {
      const tab = current.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const shift = tab.left + tab.width / 2 - (box.left + box.width / 2);
      if (Math.abs(shift) > 1) element.scrollBy({ left: shift });
      centred.current = { id: activeId, at: element.scrollLeft };
    }
    update();
    element.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [activeId, labels]);

  // Arrows sit on the physical left and right; in a right-to-left row the start is the right.
  const hiddenLeft = fade.rtl ? fade.end : fade.start;
  const hiddenRight = fade.rtl ? fade.start : fade.end;
  const scrollRow = (direction: -1 | 1) => {
    const element = row.current;
    if (element === null || typeof element.scrollBy !== 'function') return;
    element.scrollBy({ left: direction * element.clientWidth * 0.8, behavior: 'smooth' });
  };
  const words = useKitWords();
  const arrow = (side: 'left' | 'right') => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={words.scrollTabs[side]}
      onClick={() => scrollRow(side === 'left' ? -1 : 1)}
      className={`absolute bottom-2 ${(side === 'left') !== fade.rtl ? 'start-0' : 'end-0'} z-10 inline-flex size-8 items-center justify-center rounded-full border border-line bg-surface text-fg-muted shadow-sm hover:bg-muted hover:text-fg`}
    >
      <Icon
        name={side === 'left' ? 'chevron-left' : 'chevron-right'}
        className="size-4"
        mirror={false}
      />
    </button>
  );
  const arrows = (
    <>
      {hiddenLeft ? arrow('left') : null}
      {hiddenRight ? arrow('right') : null}
    </>
  );

  const mask =
    fade.start || fade.end
      ? `linear-gradient(to ${fade.rtl ? 'left' : 'right'}, ${fade.start ? 'transparent, black 2.5rem' : 'black'}, ${fade.end ? 'black calc(100% - 2.5rem), transparent' : 'black'})`
      : undefined;

  const rowClass =
    'flex gap-4 overflow-x-auto sm:gap-6 border-b border-line [scrollbar-width:none]';
  const style = mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask };

  if (aria && panelId !== undefined) {
    return (
      <div className="relative">
        <div
          ref={row}
          role="tablist"
          aria-label={label}
          style={style}
          className={rowClass}
          onKeyDown={onKeyDown}
        >
          {items.map((item) => {
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                id={tabIdOf(panelId, item.id)}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={panelId}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelect?.(item.id)}
                className={`${item.tone === 'critical' ? `${BASE} text-critical-fg ${active ? 'border-accent font-medium' : 'border-transparent'}` : active ? ACTIVE : IDLE} gap-1.5`}
              >
                {item.label}
                {item.icon === undefined ? null : <Icon name={item.icon} className="size-4" />}
                <TabMark mark={item.mark} />
                {item.srHint === undefined ? null : <span className="sr-only">{item.srHint}</span>}
              </button>
            );
          })}
        </div>
        {arrows}
      </div>
    );
  }

  return (
    <div className="relative">
      <nav ref={row} aria-label={label} style={style} className={rowClass}>
        {items.map((item) => {
          const active = item.id === activeId;
          const className =
            item.tone === 'critical'
              ? `${BASE} text-critical-fg ${active ? 'border-accent font-medium' : 'border-transparent'}`
              : active
                ? ACTIVE
                : IDLE;
          return item.href === undefined ? (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              {...(item.title === undefined ? {} : { title: item.title, 'aria-label': item.label })}
              onClick={() => onSelect?.(item.id)}
              className={className}
            >
              {item.label}
            </button>
          ) : (
            <a
              key={item.id}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              {...(item.title === undefined ? {} : { title: item.title, 'aria-label': item.label })}
              className={className}
            >
              {item.label}
            </a>
          );
        })}
      </nav>
      {arrows}
    </div>
  );
}
