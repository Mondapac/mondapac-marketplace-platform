'use client';

import {
  DndContext,
  DragOverlay,
  MouseSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragMoveEvent,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core';
import { Badge, Icon, Menu, Switch, type MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import type { BlogCategory, Placement, TreeRow } from './category-model.ts';

/** How far to the right a drag must go to drop a category under a top category. */
const INDENT_PX = 32;

/** The drag stays in the column; the sideways move only chooses the level. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export interface CategoryListProps {
  readonly rows: readonly TreeRow[];
  readonly selectedId: string | null;
  readonly nameOf: (category: BlogCategory) => string;
  /** The name of a category's parent, for "Hidden by Recipes". */
  readonly parentNameOf: (category: BlogCategory) => string | null;
  readonly mergedIntoNameOf: (category: BlogCategory) => string | null;
  readonly canEdit: boolean;
  /** Absent while a search or chip lists part of the tree: rows cannot be dragged. */
  readonly drag?: {
    readonly onDrop: (id: string, overId: string, placement: Placement) => void;
    /** Whether the drop would be refused (a category with subcategories under another). */
    readonly refused: (id: string, overId: string, placement: Placement) => boolean;
  };
  readonly busy: boolean;
  readonly onOpen: (id: string, from: HTMLElement) => void;
  readonly onShown: (category: BlogCategory, shown: boolean) => void;
  readonly menuOf: (category: BlogCategory) => readonly MenuItem[];
}

interface DragState {
  readonly id: string;
  readonly over: string | null;
  readonly placement: Placement;
}

/** The drag and drop parts of one row. */
function RowDnd({
  id,
  enabled,
  children,
}: {
  readonly id: string;
  readonly enabled: boolean;
  readonly children: (frame: {
    readonly setRef: (node: HTMLElement | null) => void;
    readonly setHandleRef: (node: HTMLElement | null) => void;
    readonly listeners: Record<string, unknown>;
    readonly dragging: boolean;
  }) => ReactNode;
}) {
  const drag = useDraggable({ id, disabled: !enabled });
  const drop = useDroppable({ id, disabled: !enabled });
  return children({
    setRef: (node) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    setHandleRef: drag.setActivatorNodeRef,
    listeners: { ...drag.listeners },
    dragging: drag.isDragging,
  });
}

/**
 * The categories as a two-level list: a subcategory is indented under its category. From 768 px
 * each row has a drag handle, the name and address, the live and all counts, the "Shown on site"
 * toggle and the row menu; on a phone each row is a card and moves are in the ⋯ menu only. A
 * click on the row opens it in the side panel. Names are text an admin typed: plain text only.
 */
export function CategoryList({
  rows,
  selectedId,
  nameOf,
  parentNameOf,
  mergedIntoNameOf,
  canEdit,
  drag,
  busy,
  onOpen,
  onShown,
  menuOf,
}: CategoryListProps) {
  const t = useTranslations('blog.categories');
  const [dragging, setDragging] = useState<DragState | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }));

  function placementOf(event: DragMoveEvent | DragEndEvent): Placement {
    const over = event.over;
    const moved = event.active.rect.current.translated;
    if (over === null || moved === null) return 'before';
    const middle = moved.top + moved.height / 2;
    const below = middle > over.rect.top + over.rect.height / 2;
    if (below && event.delta.x > INDENT_PX) return 'inside';
    return below ? 'after' : 'before';
  }

  function onMove(event: DragMoveEvent) {
    const over = event.over === null ? null : String(event.over.id);
    const next: DragState = {
      id: String(event.active.id),
      over,
      placement: placementOf(event),
    };
    if (dragging === null || dragging.over !== next.over || dragging.placement !== next.placement) {
      setDragging(next);
    }
  }

  function onEnd(event: DragEndEvent) {
    const placement = placementOf(event);
    setDragging(null);
    if (event.over === null || drag === undefined) return;
    drag.onDrop(String(event.active.id), String(event.over.id), placement);
  }

  const nameById = (id: string): string => {
    const found = rows.find((row) => row.category.id === id);
    return found === undefined ? '' : nameOf(found.category);
  };

  const indicator = (id: string, depth: 0 | 1): ReactNode => {
    if (dragging === null || dragging.over !== id || dragging.id === id) return null;
    const refused = drag?.refused(dragging.id, id, dragging.placement) ?? false;
    const inside = dragging.placement === 'inside' && depth === 0;
    // The line starts where the dropped row will start: further in for a subcategory.
    const indent = inside || depth === 1 ? 'start-10' : 'start-2';
    const edge = dragging.placement === 'before' ? '-top-0.5' : '-bottom-0.5';
    const tone = refused ? 'bg-critical-fg' : 'bg-accent';
    return (
      <span
        aria-hidden="true"
        data-drop={refused ? 'refused' : dragging.placement}
        className={`pointer-events-none absolute end-2 ${indent} ${edge} z-20 flex h-1 items-center`}
      >
        <span
          className={`-ms-1 size-2.5 shrink-0 rounded-full border-2 border-current ${
            refused ? 'text-critical-fg' : 'text-accent'
          } bg-surface`}
        />
        <span className={`h-0.5 flex-1 rounded-full ${tone}`} />
      </span>
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      onDragStart={({ active }) =>
        setDragging({ id: String(active.id), over: null, placement: 'before' })
      }
      onDragMove={onMove}
      onDragEnd={onEnd}
      onDragCancel={() => setDragging(null)}
      accessibility={{
        announcements: {
          onDragStart: ({ active }) => t('drag.picked', { name: nameById(String(active.id)) }),
          onDragOver: () => undefined,
          onDragEnd: () => undefined,
          onDragCancel: ({ active }) => t('drag.cancelled', { name: nameById(String(active.id)) }),
        },
        screenReaderInstructions: { draggable: t('drag.instructions') },
      }}
    >
      <ul className="flex flex-col divide-y divide-line" aria-label={t('list-label')}>
        {rows.map(({ category, depth }) => {
          const name = nameOf(category);
          const active = category.state === 'active';
          const parentName = parentNameOf(category);
          const mergedInto = mergedIntoNameOf(category);
          const live = depth === 0 ? category.counts.liveWithSubcategories : category.counts.live;
          const all = depth === 0 ? category.counts.allWithSubcategories : category.counts.all;
          const childCount = rows.filter((row) => row.category.parentId === category.id).length;
          return (
            <RowDnd key={category.id} id={category.id} enabled={drag !== undefined && active}>
              {(frame) => (
                <li
                  ref={frame.setRef}
                  data-category-id={category.id}
                  data-depth={depth}
                  className={`relative flex items-center gap-2 py-2 ${
                    depth === 1 ? 'ps-6 md:ps-8' : ''
                  } ${selectedId === category.id ? 'bg-selected' : ''} ${
                    frame.dragging ? 'opacity-40' : ''
                  }`}
                >
                  {indicator(category.id, depth)}
                  {drag !== undefined && active ? (
                    <span
                      ref={frame.setHandleRef}
                      {...frame.listeners}
                      aria-hidden="true"
                      title={t('drag.handle')}
                      className="hidden size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-fg-muted hover:bg-muted md:flex"
                    >
                      <Icon name="grip" />
                    </span>
                  ) : (
                    <span aria-hidden="true" className="hidden w-8 shrink-0 md:block" />
                  )}
                  <button
                    type="button"
                    aria-current={selectedId === category.id ? 'true' : undefined}
                    onClick={(event) => onOpen(category.id, event.currentTarget)}
                    className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-1 text-start focus-visible:outline-2 focus-visible:outline-focus md:grid md:grid-cols-[minmax(0,1fr)_4rem_4rem] md:items-center md:gap-3"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium wrap-anywhere">
                          <bdi>{name}</bdi>
                        </span>
                        {category.state === 'merged' ? (
                          <Badge tone="attention">
                            {t('badge.merged-into', { name: mergedInto ?? '' })}
                          </Badge>
                        ) : category.state === 'archived' ? (
                          <Badge tone="neutral">{t('badge.archived')}</Badge>
                        ) : category.hiddenByParent && category.shown ? (
                          <Badge tone="neutral">
                            {t('badge.hidden-by', { name: parentName ?? '' })}
                          </Badge>
                        ) : !category.shown ? (
                          <Badge tone="neutral">{t('badge.hidden')}</Badge>
                        ) : null}
                      </span>
                      <span className="text-sm text-fg-muted wrap-anywhere">
                        <bdi dir="ltr">{t('address', { slug: category.slug })}</bdi>
                      </span>
                      <span className="text-sm text-fg-muted md:hidden">
                        {t('counts-line', { live, all })}
                        {depth === 0 && childCount > 0
                          ? ` · ${t('subcategories', { n: childCount })}`
                          : ''}
                      </span>
                    </span>
                    <span className="hidden text-end rtl:text-start tabular-nums md:block">
                      <span className="sr-only">{t('column.live')}: </span>
                      {live}
                    </span>
                    <span className="hidden text-end rtl:text-start tabular-nums md:block">
                      <span className="sr-only">{t('column.all')}: </span>
                      {all}
                    </span>
                  </button>
                  {active ? (
                    <span className="flex shrink-0 justify-center md:w-28">
                      <Switch
                        checked={category.shown}
                        disabled={!canEdit || busy}
                        aria-label={t('shown-for', { name })}
                        onCheckedChange={(shown) => onShown(category, shown)}
                      />
                    </span>
                  ) : (
                    <span aria-hidden="true" className="hidden shrink-0 md:block md:w-28" />
                  )}
                  <span className="shrink-0">
                    {canEdit ? (
                      <Menu label={t('actions-for', { name })} items={menuOf(category)} />
                    ) : (
                      <span aria-hidden="true" className="block size-11" />
                    )}
                  </span>
                </li>
              )}
            </RowDnd>
          );
        })}
      </ul>
      {/*
       * The moving copy, a narrow card in the middle of the row's width: the row stays in place,
       * faded, and the drop line with its level dot shows on both sides of the card.
       */}
      <DragOverlay dropAnimation={null} className="pointer-events-none">
        {dragging === null ? null : (
          <div className="flex h-full items-center justify-center">
            <div className="flex w-72 max-w-[60%] items-center gap-2 rounded-md border border-line bg-surface px-2 py-1.5 opacity-90 shadow-(--mp-shadow-elevation-floating)">
              <Icon name="grip" />
              <span className="min-w-0 truncate font-medium">{nameById(dragging.id)}</span>
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
