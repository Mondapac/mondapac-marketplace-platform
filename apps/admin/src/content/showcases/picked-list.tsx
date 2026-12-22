'use client';

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Badge, IconButton, ListThumb, type SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DragHandle } from '../../attributes/feature-set-dnd.tsx';

type Control = 'up' | 'down' | 'remove' | 'drag';

const controlOf = (button: HTMLElement): string => button.dataset['control'] ?? 'drag';

/** Rows move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * The picked things of a picker field, one row each: picture, name and icon buttons. When `ordered`
 * a row is numbered and moves by its handle (mouse, touch or keyboard) or by its Up and Down
 * buttons. Each move is announced; focus stays on the moved row, and goes to the next row (or to
 * `emptyFocus`) after a removal.
 */
export function PickedList({
  rows,
  ordered,
  disabled,
  onChange,
  emptyFocus,
}: {
  readonly rows: readonly SearchSelectOption[];
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly onChange: (ids: string[]) => void;
  /** Takes the focus when the last row is removed. */
  readonly emptyFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('content.showcases.editor.items');
  const dndId = useId();
  const list = useRef<HTMLOListElement>(null);
  const [said, setSaid] = useState('');
  const pending = useRef<{ readonly id: string | null; readonly control: Control } | null>(null);
  const ids = rows.map((row) => row.value);
  const key = ids.join(',');
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Only the handle listens, and it does not scroll the page, so no long press is needed.
    useSensor(TouchSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // A caller that saves each change disables the list meanwhile, and a button that is switched off
  // loses the focus: the one in use is kept here, and gets it back when the list is on again.
  useLayoutEffect(() => {
    if (!disabled || pending.current !== null) return;
    const button = document.activeElement;
    if (!(button instanceof HTMLElement) || list.current?.contains(button) !== true) return;
    const id = button.closest<HTMLElement>('[data-row]')?.dataset['row'];
    if (id !== undefined) pending.current = { id, control: controlOf(button) as Control };
  }, [disabled]);
  useEffect(() => {
    const target = pending.current;
    if (target === null || disabled) return;
    pending.current = null;
    // Someone who has moved on to another field keeps the focus there.
    const at = document.activeElement;
    if (at !== null && at !== document.body && list.current?.contains(at) !== true) return;
    const buttons = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>(`[data-row="${target.id}"] button`) ??
        []),
    ];
    // The last row was removed, or the save came back without this one.
    if (buttons.length === 0) {
      emptyFocus.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
      return;
    }
    const wanted = buttons.find((button) => controlOf(button) === target.control);
    // At either end the button used is off: the other one of the row takes the focus.
    const instead = buttons.find((button) => !button.disabled && controlOf(button) !== 'drag');
    (wanted?.disabled === false ? wanted : instead)?.focus();
  }, [key, disabled, emptyFocus]);

  const move = (index: number, by: -1 | 1) => {
    const row = rows[index];
    if (row === undefined) return;
    pending.current = { id: row.value, control: by === -1 ? 'up' : 'down' };
    setSaid(t('moved', { name: row.label, position: index + by + 1, count: ids.length }));
    onChange(arrayMove(ids, index, index + by));
  };
  const remove = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    pending.current = { id: ids[index + 1] ?? ids[index - 1] ?? null, control: 'remove' };
    setSaid(t('removed', { name: row.label }));
    onChange(ids.filter((id) => id !== row.value));
  };

  const nameOf = (id: unknown) => rows.find((row) => row.value === id)?.label ?? '';
  const placeOf = (id: unknown) => ids.indexOf(String(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('drag.picked', { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over === null
        ? undefined
        : t('drag.over', {
            name: nameOf(active.id),
            position: placeOf(over.id),
            count: ids.length,
          }),
    onDragEnd: ({ active, over }) =>
      over === null
        ? t('drag.cancelled', { name: nameOf(active.id) })
        : t('moved', { name: nameOf(active.id), position: placeOf(over.id), count: ids.length }),
    onDragCancel: ({ active }) => t('drag.cancelled', { name: nameOf(active.id) }),
  };

  return (
    <>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <DndContext
          id={dndId}
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[verticalOnly]}
          accessibility={{
            announcements,
            screenReaderInstructions: { draggable: t('drag.instructions') },
          }}
          onDragEnd={({ active, over }) => {
            const from = ids.indexOf(String(active.id));
            const to = over === null ? -1 : ids.indexOf(String(over.id));
            if (from < 0 || to < 0 || from === to) return;
            pending.current = { id: String(active.id), control: 'drag' };
            onChange(arrayMove(ids, from, to));
          }}
        >
          <SortableContext
            items={ids}
            strategy={verticalListSortingStrategy}
            disabled={disabled || !ordered}
          >
            <ol ref={list} className="m-0 flex list-none flex-col gap-1 p-0">
              {rows.map((row, index) => (
                <PickedItem
                  key={row.value}
                  row={row}
                  index={index}
                  count={rows.length}
                  ordered={ordered}
                  disabled={disabled}
                  onMove={(by) => move(index, by)}
                  onRemove={() => remove(index)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
}

function PickedItem({
  row,
  index,
  count,
  ordered,
  disabled,
  onMove,
  onRemove,
}: {
  readonly row: SearchSelectOption;
  readonly index: number;
  readonly count: number;
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.showcases.editor.items');
  const sortable = useSortable({ id: row.value });
  // A category is told apart by the path above it.
  const path = row.image === undefined ? row.description : undefined;
  const name = path === undefined ? row.label : `${path} › ${row.label}`;
  return (
    <li
      ref={sortable.setNodeRef}
      data-row={row.value}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface px-3 py-1.5 ${
        sortable.isDragging ? 'relative z-10 shadow-lg' : ''
      }`}
    >
      {/* At least 12rem for the name: on a phone the buttons move to a line of their own. */}
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
        {ordered ? (
          <span className="flex shrink-0 items-center gap-2">
            {count > 1 ? (
              <DragHandle
                label={t('drag.handle', { name })}
                drag={{
                  setNodeRef: sortable.setNodeRef,
                  setHandleRef: sortable.setActivatorNodeRef,
                  style: {},
                  dragging: sortable.isDragging,
                  attributes: { ...sortable.attributes, disabled },
                  listeners: { ...sortable.listeners },
                }}
              />
            ) : null}
            <span className="w-5 text-sm text-fg-muted">{index + 1}</span>
          </span>
        ) : null}
        {row.image === undefined ? null : <ListThumb src={row.image} fit={row.imageFit} />}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0">
            <span className="block text-sm break-words text-fg">{row.label}</span>
            {path === undefined ? null : (
              <span className="block text-xs break-words text-fg-muted">{path}</span>
            )}
          </span>
          {row.note === undefined ? null : <Badge tone="attention">{row.note}</Badge>}
        </span>
      </div>
      <div className="ms-auto flex shrink-0 gap-1">
        {ordered ? (
          <>
            <IconButton
              icon="chevron-up"
              label={t('up', { name })}
              data-control="up"
              disabled={disabled || index === 0}
              className="max-sm:size-11"
              onClick={() => onMove(-1)}
            />
            <IconButton
              icon="chevron-down"
              label={t('down', { name })}
              data-control="down"
              disabled={disabled || index === count - 1}
              className="max-sm:size-11"
              onClick={() => onMove(1)}
            />
          </>
        ) : null}
        <IconButton
          icon="x"
          label={t('remove', { name })}
          data-control="remove"
          disabled={disabled}
          className="max-sm:size-11"
          onClick={onRemove}
        />
      </div>
    </li>
  );
}
