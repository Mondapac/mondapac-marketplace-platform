'use client';

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '@mondapac/ui';
import { type ReactNode } from 'react';

/** What the sortable parts of one row or group hand to the markup that renders it. */
export interface DragParts {
  readonly setNodeRef: (node: HTMLElement | null) => void;
  readonly setHandleRef: (node: HTMLElement | null) => void;
  readonly style: React.CSSProperties;
  readonly dragging: boolean;
  /** Spread on the handle: its role and keys. */
  readonly attributes: Record<string, unknown>;
  /** Pointer and keyboard listeners: on the handle, or on the whole card on a phone (long press). */
  readonly listeners: Record<string, unknown>;
}

const rowId = (code: string) => `row:${code}`;
const groupId = (code: string) => `group:${code}`;
const dropId = (code: string) => `drop:${code}`;

function kindOf(data: unknown): string {
  const type = (data as { type?: unknown } | undefined)?.type;
  return typeof type === 'string' ? type : '';
}

/** A row goes to the row or empty group under the pointer; a group only to another group. */
const collisions: CollisionDetection = (args) => {
  const type = kindOf(args.active.data.current);
  const wanted = type === 'group' ? ['group'] : ['row', 'drop'];
  const containers = args.droppableContainers.filter((container) =>
    wanted.includes(kindOf(container.data.current)),
  );
  const scoped = { ...args, droppableContainers: containers };
  if (type === 'group') return closestCenter(scoped);
  const within = pointerWithin(scoped);
  const rows = within.filter((hit) => String(hit.id).startsWith('row:'));
  if (rows.length > 0) return rows;
  return within.length > 0 ? within : closestCenter(scoped);
};

/** The `useSortable` of one attribute row, as parts for the row markup. */
export function useRowDrag(code: string, group: string): DragParts {
  const sortable = useSortable({ id: rowId(code), data: { type: 'row', code, group } });
  return {
    setNodeRef: sortable.setNodeRef,
    setHandleRef: sortable.setActivatorNodeRef,
    style: {
      transform: CSS.Translate.toString(sortable.transform),
      transition: sortable.transition,
    },
    dragging: sortable.isDragging,
    attributes: { ...sortable.attributes },
    listeners: { ...sortable.listeners },
  };
}

/** The `useSortable` of one group section. */
export function useGroupDrag(code: string, disabled: boolean): DragParts {
  const sortable = useSortable({ id: groupId(code), data: { type: 'group', code }, disabled });
  return {
    setNodeRef: sortable.setNodeRef,
    setHandleRef: sortable.setActivatorNodeRef,
    style: {
      transform: CSS.Translate.toString(sortable.transform),
      transition: sortable.transition,
    },
    dragging: sortable.isDragging,
    attributes: { ...sortable.attributes },
    listeners: { ...sortable.listeners },
  };
}

/** The grip button: where a mouse or the keyboard picks a row or a group up. */
export function DragHandle({
  drag,
  label,
  hint,
}: {
  readonly drag: DragParts;
  readonly label: string;
  readonly hint?: string;
}) {
  return (
    <button
      type="button"
      ref={drag.setHandleRef}
      aria-label={label}
      title={hint ?? label}
      data-drag=""
      {...drag.attributes}
      {...drag.listeners}
      className="inline-flex size-(--mp-size-control-sm) shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-icon hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus active:cursor-grabbing"
    >
      <Icon name="grip" />
    </button>
  );
}

/** The rows of one group: sortable among themselves and a drop target when the group is empty. */
export function RowList({
  group,
  codes,
  disabled,
  children,
}: {
  readonly group: string;
  readonly codes: readonly string[];
  readonly disabled: boolean;
  readonly children: ReactNode;
}) {
  const drop = useDroppable({ id: dropId(group), data: { type: 'drop', group }, disabled });
  return (
    <div
      ref={drop.setNodeRef}
      className={drop.isOver ? 'rounded-b-lg bg-muted/40' : undefined}
      data-drop={group}
    >
      <SortableContext
        items={codes.map(rowId)}
        strategy={verticalListSortingStrategy}
        disabled={disabled}
      >
        {children}
      </SortableContext>
    </div>
  );
}

/** The words said while dragging; the editor builds them from its state and its messages. */
export interface DragWords {
  readonly pickedRow: (code: string) => string;
  readonly pickedGroup: (code: string) => string;
  /** Where a row would land if dropped now (`null` when not over a place). */
  readonly overRow: (code: string, group: string, index: number) => string;
  readonly overGroup: (code: string, index: number) => string;
  readonly droppedRow: (code: string, group: string, index: number) => string;
  readonly droppedGroup: (code: string, index: number) => string;
  readonly cancelled: (name: string) => string;
  readonly instructions: string;
}

interface Place {
  readonly group: string;
  readonly index: number;
}

/**
 * The drag-and-drop frame of the editor. It only reports: `onMoveRow(code, group, index)` and
 * `onMoveGroup(code, index)` say where the dropped item goes; the editor changes its state.
 */
export function DragFrame({
  groups,
  words,
  onMoveRow,
  onMoveGroup,
  children,
}: {
  /** Every group in order with its rows' codes. */
  readonly groups: readonly { readonly code: string; readonly rows: readonly string[] }[];
  readonly words: DragWords;
  readonly onMoveRow: (code: string, to: Place) => void;
  readonly onMoveGroup: (code: string, index: number) => void;
  readonly children: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A long press on a card starts the drag; a swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** Where an `over` id puts the row `code`: its group and place. */
  function placeOf(code: string, over: UniqueIdentifier | undefined): Place | null {
    if (over === undefined) return null;
    const id = String(over);
    if (id.startsWith('drop:')) {
      const group = groups.find((g) => g.code === id.slice(5));
      if (group === undefined) return null;
      const others = group.rows.filter((row) => row !== code);
      return { group: group.code, index: others.length };
    }
    if (!id.startsWith('row:')) return null;
    const target = id.slice(4);
    const group = groups.find((g) => g.rows.includes(target));
    if (group === undefined) return null;
    // Over its own place: nowhere to go.
    if (target === code) return { group: group.code, index: group.rows.indexOf(code) };
    const without = group.rows.filter((row) => row !== code);
    const at = without.indexOf(target);
    // Dropped on a row below it in its own group: after it; anywhere else: before it.
    const sameGroup = group.rows.includes(code);
    const after = sameGroup && group.rows.indexOf(code) < group.rows.indexOf(target);
    return { group: group.code, index: at + (after ? 1 : 0) };
  }

  const announcements: Announcements = {
    onDragStart({ active }) {
      const code = String(active.data.current?.code ?? '');
      return active.data.current?.type === 'group'
        ? words.pickedGroup(code)
        : words.pickedRow(code);
    },
    onDragOver({ active, over }) {
      const code = String(active.data.current?.code ?? '');
      if (active.data.current?.type === 'group') {
        const to =
          over === null ? -1 : groups.findIndex((g) => groupId(g.code) === String(over.id));
        return to < 0 ? undefined : words.overGroup(code, to);
      }
      const place = placeOf(code, over?.id);
      return place === null ? undefined : words.overRow(code, place.group, place.index);
    },
    onDragEnd({ active, over }) {
      const code = String(active.data.current?.code ?? '');
      if (active.data.current?.type === 'group') {
        const to =
          over === null ? -1 : groups.findIndex((g) => groupId(g.code) === String(over.id));
        return to < 0 ? words.cancelled(code) : words.droppedGroup(code, to);
      }
      const place = placeOf(code, over?.id);
      return place === null
        ? words.cancelled(code)
        : words.droppedRow(code, place.group, place.index);
    },
    onDragCancel({ active }) {
      return words.cancelled(String(active.data.current?.code ?? ''));
    },
  };

  function end(event: DragEndEvent) {
    const { active, over } = event;
    if (over === null) return;
    const data = active.data.current;
    if (data?.type === 'group') {
      const to = groups.findIndex((g) => groupId(g.code) === String(over.id));
      if (to >= 0) onMoveGroup(String(data.code), to);
      return;
    }
    const place = placeOf(String(data?.code), over.id);
    if (place !== null) onMoveRow(String(data?.code), place);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisions}
      accessibility={{ announcements, screenReaderInstructions: { draggable: words.instructions } }}
      onDragEnd={end}
    >
      <SortableContext
        items={groups.map((g) => groupId(g.code))}
        strategy={verticalListSortingStrategy}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
}
