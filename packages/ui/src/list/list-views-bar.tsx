'use client';

import { type KeyboardEvent } from 'react';
import { Button } from '../form/button.tsx';
import { Icon } from '../icon/icon.tsx';
import { Menu, type MenuItem } from '../overlay/menu.tsx';
import { Tabs, type TabItem, type TabsProps } from '../shell/tabs.tsx';

/** One group of views: display only, a list of ids of views the bar already has. */
export interface ViewGroup {
  readonly id: string;
  readonly label: string;
  /** The group's number (the sum of its views), shown beside the label; absent while counts load. */
  readonly count?: number;
  /** `attention` draws the number in the attention colour when it is above zero. */
  readonly tone?: 'attention';
  /** The ids of the group's views, in order. */
  readonly viewIds: readonly string[];
  /** False for a group that is one view (All): no chip row under it. */
  readonly chips?: boolean;
}

export interface ViewGroupsProps {
  /** Name of the group row landmark. */
  readonly label: string;
  /** Name of the chip row of the open group. */
  readonly chipsLabel: string;
  readonly groups: readonly ViewGroup[];
  /** The user picked a group: the page chooses which of its views to open. */
  readonly onSelect: (groupId: string) => void;
  /** Said politely to screen readers after a change ("Courier problems, 3 shipments"). */
  readonly announce: string;
  /** A muted line under the chip row ("An order can appear in more than one view"); only while chips show. */
  readonly note?: string;
  /** The saved filters menu at the end of the row. Items not in any group are saved filters. */
  readonly saved: {
    /** The button's name and the menu's: "Saved filters". */
    readonly label: string;
    /** "Save current filter"; null hides it. */
    readonly save: { readonly label: string; readonly onClick: () => void } | null;
  };
}

export interface ListViewsBarProps extends TabsProps {
  /** The "Manage filters" link at the end of the row; null hides it (saved filters did not load). */
  readonly manage: { readonly label: string; readonly onClick: () => void } | null;
  /**
   * Groups over the views. Without it the bar is one row of tabs. With it, row 1 is the groups,
   * row 2 the open group's views as chips, and the saved filters move into a menu.
   */
  readonly groups?: ViewGroupsProps;
}

/**
 * The view tabs of a list (built-in views first, then the saved filters) with the "Manage filters"
 * link at the end of the row. On a phone the link keeps only its icon, named for screen readers.
 * With `groups` the views are grouped (see `ViewGroupsProps`).
 */
export function ListViewsBar({ manage, groups, ...tabs }: ListViewsBarProps) {
  if (groups !== undefined) return <GroupedViewsBar manage={manage} groups={groups} tabs={tabs} />;
  return (
    <div className="flex items-stretch">
      <div className="min-w-0 flex-1">
        <Tabs {...tabs} />
      </div>
      {manage === null ? null : (
        <div className="flex shrink-0 items-center border-b border-line ps-3">
          <Button variant="link" size="sm" onClick={manage.onClick}>
            <Icon name="sliders" />
            <span className="sr-only sm:not-sr-only">{manage.label}</span>
          </Button>
        </div>
      )}
    </div>
  );
}

const groupId = (id: string) => `views-group-${id}`;
const chipId = (id: string) => `views-chip-${id}`;

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-focus';

/** Arrow keys, Home and End over a row of buttons: select the target and keep focus on it. */
function arrowKeys(
  event: KeyboardEvent<HTMLElement>,
  ids: readonly string[],
  activeId: string,
  select: (id: string) => void,
  domId: (id: string) => string,
) {
  const index = ids.indexOf(activeId);
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
  const step = (forward: boolean) => (forward !== rtl ? 1 : -1);
  let next: number;
  if (event.key === 'ArrowRight') next = index + step(true);
  else if (event.key === 'ArrowLeft') next = index + step(false);
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = ids.length - 1;
  else return;
  event.preventDefault();
  const target = ids[(next + ids.length) % ids.length];
  if (target === undefined) return;
  select(target);
  const button = document.getElementById(domId(target));
  button?.focus();
  // Whole, also in a row that scrolls.
  button?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
}

function GroupedViewsBar({
  manage,
  groups,
  tabs,
}: {
  readonly manage: ListViewsBarProps['manage'];
  readonly groups: ViewGroupsProps;
  readonly tabs: TabsProps;
}) {
  const { activeId, items, onSelect } = tabs;
  const grouped = new Set(groups.groups.flatMap((group) => group.viewIds));
  const saved = items.filter((item) => !grouped.has(item.id));
  const open = groups.groups.find((group) => group.viewIds.includes(activeId)) ?? null;
  const openSaved = saved.find((item) => item.id === activeId) ?? null;
  const byId = new Map<string, TabItem>(items.map((item) => [item.id, item]));
  const chips =
    open === null || open.chips === false
      ? []
      : open.viewIds.flatMap((id) => {
          const item = byId.get(id);
          return item === undefined ? [] : [item];
        });
  const groupIds = groups.groups.map((group) => group.id);

  const menu: MenuItem[] = [
    ...saved.map((item) => ({
      id: item.id,
      label: item.label,
      checked: item.id === activeId,
      onSelect: () => onSelect?.(item.id),
    })),
    ...(groups.saved.save === null
      ? []
      : [
          {
            id: 'save-current',
            label: groups.saved.save.label,
            icon: 'star' as const,
            onSelect: groups.saved.save.onClick,
          },
        ]),
    ...(manage === null
      ? []
      : [
          {
            id: 'manage',
            label: manage.label,
            icon: 'sliders' as const,
            onSelect: manage.onClick,
          },
        ]),
  ];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3 sm:border-b sm:border-line">
        <div
          role="tablist"
          aria-label={groups.label}
          onKeyDown={(event) =>
            arrowKeys(event, groupIds, open?.id ?? groupIds[0] ?? '', groups.onSelect, groupId)
          }
          className="grid min-w-0 grid-cols-[minmax(min-content,1.45fr)_minmax(min-content,1.25fr)_minmax(min-content,1fr)_minmax(min-content,0.6fr)] gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] sm:flex sm:overflow-visible sm:flex-1 sm:gap-6 sm:border-b-0"
        >
          {groups.groups.map((group) => {
            const active = open?.id === group.id;
            const lit = group.tone === 'attention' && (group.count ?? 0) > 0;
            return (
              <button
                key={group.id}
                id={groupId(group.id)}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active || (open === null && group === groups.groups[0]) ? 0 : -1}
                onClick={() => groups.onSelect(group.id)}
                className={`flex min-h-12 min-w-11 flex-col items-center justify-center whitespace-nowrap border-b-2 px-0.5 text-sm sm:flex-row sm:gap-1.5 sm:px-1 sm:text-base ${FOCUS} max-sm:-outline-offset-2! ${
                  active
                    ? 'border-accent font-medium text-fg'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                <span>{group.label}</span>
                {group.count === undefined ? null : (
                  <span
                    className={`text-xs tabular-nums sm:text-sm ${lit ? 'font-medium text-attention-fg' : ''}`}
                  >
                    {group.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {menu.length === 0 ? null : (
          <div className="flex shrink-0 items-center max-sm:justify-end sm:pb-1">
            <Menu
              label={
                openSaved === null
                  ? groups.saved.label
                  : `${groups.saved.label}: ${openSaved.label}`
              }
              text={openSaved === null ? groups.saved.label : openSaved.label}
              active={openSaved !== null}
              items={menu}
              width="default"
            />
          </div>
        )}
      </div>
      {chips.length === 0 ? null : (
        <div
          role="radiogroup"
          aria-label={groups.chipsLabel}
          onKeyDown={(event) =>
            arrowKeys(
              event,
              chips.map((chip) => chip.id),
              activeId,
              (id) => onSelect?.(id),
              chipId,
            )
          }
          className="flex flex-wrap gap-2"
        >
          {chips.map((chip) => {
            const checked = chip.id === activeId;
            return (
              <button
                key={chip.id}
                id={chipId(chip.id)}
                type="button"
                role="radio"
                aria-checked={checked}
                // The name is the label; the title is a hint and must not replace it.
                aria-label={chip.label}
                tabIndex={checked ? 0 : -1}
                {...(chip.title === undefined ? {} : { title: chip.title })}
                onClick={() => onSelect?.(chip.id)}
                className={`inline-flex min-h-11 items-center sm:min-h-8 whitespace-nowrap rounded-full border px-3 text-sm ${FOCUS} ${
                  checked
                    ? 'border-accent bg-muted font-medium text-fg'
                    : 'border-line-control text-fg-secondary hover:bg-muted'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}
      {chips.length === 0 || groups.note === undefined ? null : (
        <p className="text-sm text-fg-muted">{groups.note}</p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {groups.announce}
      </p>
    </div>
  );
}
