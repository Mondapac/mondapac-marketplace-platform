'use client';

import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Badge, Icon, Menu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  directionOf,
  keyResult,
  nameOf,
  typeAhead,
  type TreeKey,
  type VisibleRow,
} from './tree-model.ts';
import type { CategoryRow, CategoryStatus } from './types.ts';

const STATUS_TONE: Record<CategoryStatus, 'success' | 'neutral' | 'attention'> = {
  active: 'success',
  hidden: 'neutral',
  merged: 'attention',
  archived: 'neutral',
};
const NAV_KEYS = new Set<string>([
  'ArrowDown',
  'ArrowUp',
  'ArrowRight',
  'ArrowLeft',
  'Home',
  'End',
  '*',
]);

export interface CategoryTreeProps {
  readonly label: string;
  readonly list: readonly VisibleRow[];
  readonly locale: string;
  readonly selectedId: string | null;
  /** The count of live products, already worded ("12" or "at least 12"). */
  readonly countText: (liveProducts: number) => string;
  readonly onSelect: (id: string) => void;
  readonly onExpand: (id: string, open: boolean) => void;
  readonly onExpandSiblings: (id: string) => void;
  /**
   * The row menu (Move up, Move down) on the picked row and the row under the pointer; absent for a
   * reader and for a status that cannot be reordered. `edge` says where the row sits among its
   * siblings in the whole tree, not only among those a filter lists.
   */
  readonly rowMenu?: {
    readonly allowed: (row: CategoryRow) => boolean;
    readonly edge: (id: string) => { readonly first: boolean; readonly last: boolean };
    readonly onMove: (id: string, direction: 'up' | 'down') => void;
    readonly busy: boolean;
  };
  /**
   * Drag to change the order among siblings (never the parent). Absent for a reader and while a
   * filter lists only part of the tree. `onDrop` names the row it was dropped on; the owner works
   * out the place. `place` is the place of a row among its live siblings, `placeOver` the place a
   * drop on another row would take (null: not a place).
   */
  readonly drag?: {
    readonly allowed: (row: CategoryRow) => boolean;
    readonly onDrop: (id: string, overId: string) => void;
    readonly total: (id: string) => number;
    readonly placeOver: (id: string, overId: string) => number | null;
  };
}

/** The drag stays in the column: rows move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** A row can only be dropped among its own siblings: the other rows are not places. */
const siblingsOnly: CollisionDetection = (args) => {
  const parent: unknown = args.active.data.current?.['parentId'];
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (container) => container.data.current?.['parentId'] === parent,
    ),
  });
};

interface RowFrame {
  readonly setRef: (node: HTMLElement | null) => void;
  readonly setHandleRef: (node: HTMLElement | null) => void;
  readonly handleListeners: Record<string, unknown>;
  readonly style: React.CSSProperties | undefined;
  readonly dragging: boolean;
}

/** The drag and drop parts of one row, as a frame the row's markup is drawn in. */
function RowDnd({
  id,
  parentId,
  enabled,
  children,
}: {
  readonly id: string;
  readonly parentId: string | null;
  readonly enabled: boolean;
  readonly children: (frame: RowFrame) => ReactNode;
}) {
  const data = { parentId };
  const drag = useDraggable({ id, data, disabled: !enabled });
  const drop = useDroppable({ id, data, disabled: !enabled });
  return children({
    setRef: (node) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    setHandleRef: drag.setActivatorNodeRef,
    handleListeners: { ...drag.listeners },
    style: drag.isDragging
      ? {
          transform: CSS.Translate.toString(drag.transform),
          position: 'relative',
          zIndex: 10,
          boxShadow: '0 4px 14px rgb(0 0 0 / 0.25)',
        }
      : undefined,
    dragging: drag.isDragging,
  });
}

/**
 * The category tree as a WAI-ARIA tree: one tab stop (the focused row), arrows move, Right and Left
 * open and close, Home and End jump, `*` opens the siblings, typing jumps to a name, Enter or
 * Space picks the row. A name is text an admin entered and is rendered as plain text.
 */
export function CategoryTree({
  label,
  list,
  locale,
  selectedId,
  countText,
  onSelect,
  onExpand,
  onExpandSiblings,
  rowMenu,
  drag,
}: CategoryTreeProps) {
  const t = useTranslations('categories');
  const [dragging, setDragging] = useState<{
    readonly id: string;
    readonly over: string | null;
  } | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A long press starts the drag; a swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
  );
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const root = useRef<HTMLUListElement>(null);
  const moveDom = useRef(false);

  // The one tab stop: the focused row, else the selected one, else the first.
  const tabStop =
    [focusId, selectedId].find((id) => id !== null && list.some((e) => e.row.id === id)) ??
    list[0]?.row.id ??
    null;

  // A filter or a search can remove the row that has focus; the browser then drops focus to the
  // page. Keep it in the tree: the row that took its place in the list, else the last one.
  const lastList = useRef<readonly VisibleRow[]>(list);
  const inside = useRef(false);
  useEffect(() => {
    const before = lastList.current;
    lastList.current = list;
    if (focusId === null || list.some((entry) => entry.row.id === focusId)) return;
    const index = before.findIndex((entry) => entry.row.id === focusId);
    const next = list[Math.min(Math.max(index, 0), list.length - 1)];
    if (next === undefined) return;
    if (inside.current && document.activeElement === document.body) moveDom.current = true;
    setFocusId(next.row.id);
  }, [list, focusId]);

  useEffect(() => {
    if (!moveDom.current || focusId === null) return;
    // The row to focus is not in the list yet (or any more): keep the wish for the next pass.
    if (!list.some((entry) => entry.row.id === focusId)) return;
    moveDom.current = false;
    root.current?.querySelector<HTMLElement>(`[data-row-id="${focusId}"]`)?.focus();
  }, [focusId, list]);

  function onKeyDown(event: React.KeyboardEvent<HTMLLIElement>, id: string) {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
    if (event.altKey) {
      // Alt + Up / Down moves the row one place among its siblings (the keyboard way to reorder).
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const row = list.find((entry) => entry.row.id === id)?.row;
      if (rowMenu === undefined || row === undefined || !rowMenu.allowed(row)) return;
      event.preventDefault();
      const edge = rowMenu.edge(id);
      const up = event.key === 'ArrowUp';
      if (!rowMenu.busy && !(up ? edge.first : edge.last)) rowMenu.onMove(id, up ? 'up' : 'down');
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
      return;
    }
    if (NAV_KEYS.has(event.key)) {
      event.preventDefault();
      const result = keyResult(list, id, event.key as TreeKey);
      if (result.kind === 'focus') {
        moveDom.current = true;
        setFocusId(result.id);
      } else if (result.kind === 'expand') onExpand(id, true);
      else if (result.kind === 'collapse') onExpand(id, false);
      else if (result.kind === 'expand-siblings') onExpandSiblings(id);
      return;
    }
    if (event.key.length === 1) {
      const now = Date.now();
      const text = (now - typed.current.at > 700 ? '' : typed.current.text) + event.key;
      typed.current = { text, at: now };
      const hit = typeAhead(list, id, text, locale);
      if (hit !== null) {
        moveDom.current = true;
        setFocusId(hit);
      }
    }
  }

  const direction = directionOf(locale);
  const nameById = (id: string): string => {
    const found = list.find((entry) => entry.row.id === id);
    return found === undefined ? '' : nameOf(found.row, locale);
  };
  function finish(event: DragEndEvent) {
    const from = String(event.active.id);
    const over = event.over === null ? null : String(event.over.id);
    setDragging(null);
    if (over !== null && drag !== undefined) drag.onDrop(from, over);
  }
  // Where the dragged row would land: a line above the row it is over when it comes from below,
  // under it when it comes from above.
  const indicatorOf = (id: string): 'before' | 'after' | null => {
    if (dragging === null || dragging.over !== id || dragging.id === id) return null;
    const from = list.findIndex((entry) => entry.row.id === dragging.id);
    const to = list.findIndex((entry) => entry.row.id === id);
    return from < 0 || to < 0 ? null : to > from ? 'after' : 'before';
  };
  const words =
    drag === undefined
      ? undefined
      : {
          onDragStart: ({ active }: { active: { id: unknown } }) =>
            t('toolbar.drag-picked', { name: nameById(String(active.id)) }),
          onDragOver: ({
            active,
            over,
          }: {
            active: { id: unknown };
            over: { id: unknown } | null;
          }) => {
            const place = over === null ? null : drag.placeOver(String(active.id), String(over.id));
            return place === null
              ? undefined
              : t('toolbar.drag-over', {
                  name: nameById(String(active.id)),
                  n: place + 1,
                  total: drag.total(String(active.id)),
                });
          },
          onDragEnd: ({
            active,
            over,
          }: {
            active: { id: unknown };
            over: { id: unknown } | null;
          }) => {
            const place = over === null ? null : drag.placeOver(String(active.id), String(over.id));
            return place === null
              ? t('toolbar.drag-cancelled', { name: nameById(String(active.id)) })
              : t('toolbar.drag-dropped', {
                  name: nameById(String(active.id)),
                  n: place + 1,
                  total: drag.total(String(active.id)),
                });
          },
          onDragCancel: ({ active }: { active: { id: unknown } }) =>
            t('toolbar.drag-cancelled', { name: nameById(String(active.id)) }),
        };
  return (
    <DndContext
      id="category-tree-dnd"
      sensors={sensors}
      collisionDetection={siblingsOnly}
      modifiers={[verticalOnly]}
      accessibility={{
        ...(words === undefined ? {} : { announcements: words }),
        screenReaderInstructions: { draggable: t('toolbar.drag-help') },
      }}
      onDragStart={(event) => setDragging({ id: String(event.active.id), over: null })}
      onDragOver={(event) =>
        setDragging({
          id: String(event.active.id),
          over: event.over === null ? null : String(event.over.id),
        })
      }
      onDragEnd={finish}
      onDragCancel={() => setDragging(null)}
    >
      <ul ref={root} role="tree" aria-label={label} className="m-0 list-none p-0">
        {list.map(({ row, hasChildren, expanded, posInSet, setSize }) => {
          const name = nameOf(row, locale);
          const selected = row.id === selectedId;
          const draggable = drag !== undefined && drag.allowed(row);
          const indicator = indicatorOf(row.id);
          return (
            <RowDnd key={row.id} id={row.id} parentId={row.parentId} enabled={draggable}>
              {(frame) => (
                <li
                  ref={frame.setRef}
                  role="treeitem"
                  data-row-id={row.id}
                  aria-level={row.depth + 1}
                  aria-posinset={posInSet}
                  aria-setsize={setSize}
                  aria-selected={selected}
                  {...(hasChildren ? { 'aria-expanded': expanded } : {})}
                  tabIndex={row.id === tabStop ? 0 : -1}
                  onKeyDown={(event) => onKeyDown(event, row.id)}
                  onFocus={(event) => {
                    inside.current = true;
                    if (event.target === event.currentTarget) setFocusId(row.id);
                  }}
                  onBlur={(event) => {
                    // Focus going to something outside the tree ends "focus is in the tree".
                    if (!root.current?.contains(event.relatedTarget)) {
                      inside.current = event.relatedTarget === null;
                    }
                  }}
                  onClick={() => onSelect(row.id)}
                  onMouseEnter={() => setHoverId(row.id)}
                  onMouseLeave={() => setHoverId((was) => (was === row.id ? null : was))}
                  style={{ paddingInlineStart: `${row.depth * 1.25 + 0.5}rem`, ...frame.style }}
                  className={[
                    'flex min-h-11 cursor-pointer items-center gap-2 border-b border-line py-1 pe-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                    frame.dragging
                      ? 'bg-surface font-medium'
                      : selected
                        ? 'bg-selected font-medium'
                        : 'hover:bg-muted',
                    indicator === 'before' ? 'border-t-4 border-t-accent' : '',
                    indicator === 'after' ? '-mb-0.5 border-b-4 border-b-accent' : '',
                  ].join(' ')}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-hidden="true"
                      // 44 px to hit, 24 px of layout (the row is the keyboard target; this is for the pointer).
                      className="-mx-2.5 flex size-11 shrink-0 items-center justify-center rounded text-icon"
                      onClick={(event) => {
                        event.stopPropagation();
                        onExpand(row.id, !expanded);
                      }}
                    >
                      <Icon name={expanded ? 'chevron-down' : 'chevron-right'} />
                    </button>
                  ) : (
                    <span aria-hidden="true" className="size-6 shrink-0" />
                  )}
                  <span
                    dir={row.names.some((entry) => entry.locale === locale) ? direction : 'auto'}
                    className="min-w-0 flex-1 truncate"
                  >
                    {name}
                  </span>
                  {row.status === 'active' ? null : (
                    <Badge tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
                  )}
                  <span className="shrink-0 text-sm text-fg-muted">
                    {countText(row.counts.liveProducts)}
                  </span>
                  {draggable ? (
                    <button
                      type="button"
                      ref={frame.setHandleRef}
                      tabIndex={-1}
                      aria-hidden="true"
                      data-drag-handle=""
                      title={t('toolbar.drag-handle', { name })}
                      {...frame.handleListeners}
                      onClick={(event) => event.stopPropagation()}
                      className={[
                        'size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-icon hover:bg-muted active:cursor-grabbing max-sm:size-11',
                        selected || hoverId === row.id || focusId === row.id
                          ? 'inline-flex'
                          : 'hidden [@media(pointer:coarse)]:inline-flex',
                      ].join(' ')}
                    >
                      <Icon name="grip" />
                    </button>
                  ) : null}
                  {rowMenu !== undefined &&
                  rowMenu.allowed(row) &&
                  (selected || hoverId === row.id || focusId === row.id) ? (
                    // The menu is its own control: a click or key in it never picks the row.
                    <span
                      role="presentation"
                      className="shrink-0"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <Menu
                        label={t('row-menu', { name })}
                        items={[
                          {
                            id: 'up',
                            label: t('toolbar.move-up'),
                            disabled: rowMenu.busy || rowMenu.edge(row.id).first,
                            ...(rowMenu.edge(row.id).first
                              ? {
                                  reason: rowMenu.edge(row.id).last
                                    ? t('toolbar.reason-only')
                                    : t('toolbar.reason-first'),
                                }
                              : {}),
                            onSelect: () => rowMenu.onMove(row.id, 'up'),
                          },
                          {
                            id: 'down',
                            label: t('toolbar.move-down'),
                            disabled: rowMenu.busy || rowMenu.edge(row.id).last,
                            ...(rowMenu.edge(row.id).last
                              ? {
                                  reason: rowMenu.edge(row.id).first
                                    ? t('toolbar.reason-only')
                                    : t('toolbar.reason-last'),
                                }
                              : {}),
                            onSelect: () => rowMenu.onMove(row.id, 'down'),
                          },
                        ]}
                      />
                    </span>
                  ) : null}
                </li>
              )}
            </RowDnd>
          );
        })}
      </ul>
    </DndContext>
  );
}
