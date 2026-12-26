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
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Badge, IconButton, ListThumb, type SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useConfirmRemove, type Removal } from '../confirm-remove.tsx';
import { DragHandle } from '../../attributes/feature-set-dnd.tsx';

type Control = 'up' | 'down' | 'remove' | 'drag';

const controlOf = (button: HTMLElement): string => button.dataset['control'] ?? 'drag';

/** What an editor may add to the rows; a plain picker uses none of it. */
export interface RowLooks {
  /** `cards`: side by side where they fit, dragged in both directions. */
  readonly layout?: 'list' | 'cards';
  /** A narrow place: no numbers, and the buttons stay beside the name where they fit. */
  readonly compact?: boolean;
  /** The description is a detail of the row (a kind, an address), not the path above its name. */
  readonly detailed?: boolean;
  /** The name is a button that opens the row; `current` is the open one. */
  readonly onOpen?: ((id: string) => void) | undefined;
  readonly current?: string | null;
  /** More controls of a row, before its Up and Down. */
  readonly controls?: (id: string) => ReactNode;
  /** More of a row, under its name and buttons. */
  readonly body?: (id: string) => ReactNode;
  /** `false`: no remove button (the editor removes a row in its own place). */
  readonly removable?: boolean;
}

/** Asks before a row leaves (docs/design/delete-confirmation.md); a plain picker does not ask. */
type ConfirmRemoval = Removal['effect'];

/** Rows move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * The picked things of a picker field, one row each: picture, name and icon buttons. When `ordered`
 * a row is numbered and moves by its handle (mouse, touch or keyboard) or by its Up and Down
 * buttons. Each move is announced; focus stays on the moved row, and goes to the next row (or to
 * `emptyFocus`) after a removal. An editor of these things can open a row, add its own controls to
 * it and lay the rows out as cards.
 */
export function PickedList({
  rows,
  ordered,
  disabled,
  onChange,
  emptyFocus,
  confirmRemoval,
  ...looks
}: RowLooks & {
  readonly rows: readonly SearchSelectOption[];
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly onChange: (ids: string[]) => void;
  /** Takes the focus when the last row is removed. */
  readonly emptyFocus: RefObject<HTMLElement | null>;
  /** Set where a row holds work of its own (a link with its label, a column): Remove asks first. */
  readonly confirmRemoval?: ConfirmRemoval;
}) {
  const t = useTranslations('picker');
  const dndId = useId();
  const removal = useConfirmRemove();
  const cards = looks.layout === 'cards';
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
  // In the same commit as the list coming back on, not in a later task: the focus is back before
  // the page paints, so a key pressed meanwhile does not land on the page body (and a test that
  // checks the focus as soon as the saved list shows does not race it).
  useLayoutEffect(() => {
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
      emptyFocus.current
        ?.querySelector<HTMLElement>('[role="combobox"], [data-empty-focus]')
        ?.focus();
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

  const askRemove = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    if (confirmRemoval === undefined) remove(index);
    else {
      removal.ask({
        what: { name: row.label },
        effect: confirmRemoval,
        onConfirm: () => remove(index),
      });
    }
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
      {removal.dialog}
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <DndContext
          id={dndId}
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={cards ? [] : [verticalOnly]}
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
            strategy={cards ? rectSortingStrategy : verticalListSortingStrategy}
            disabled={disabled || !ordered}
          >
            <ol
              ref={list}
              className={`m-0 list-none p-0 ${
                cards
                  ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3'
                  : 'flex flex-col gap-1'
              }`}
            >
              {rows.map((row, index) => (
                <PickedItem
                  key={row.value}
                  {...looks}
                  row={row}
                  index={index}
                  count={rows.length}
                  ordered={ordered}
                  disabled={disabled}
                  onMove={(by) => move(index, by)}
                  onRemove={() => askRemove(index)}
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
  layout,
  compact = false,
  detailed = false,
  onOpen,
  current,
  controls,
  body,
  removable = true,
}: RowLooks & {
  readonly row: SearchSelectOption;
  readonly index: number;
  readonly count: number;
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('picker');
  const sortable = useSortable({ id: row.value });
  // A category is told apart by the path above it.
  const path = detailed || row.image === undefined ? row.description : undefined;
  const name = path === undefined || detailed ? row.label : `${path} › ${row.label}`;
  const open = current === row.value;
  return (
    <li
      ref={sortable.setNodeRef}
      data-row={row.value}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-surface px-3 py-1.5 ${
        open ? 'border-accent ring-1 ring-accent' : 'border-line'
      } ${layout === 'cards' ? 'content-start' : ''} ${
        sortable.isDragging ? 'relative z-10 shadow-lg' : ''
      }`}
    >
      {/* At least 12rem for the name: on a phone the buttons move to a line of their own. */}
      <div
        className={`flex min-w-0 flex-1 items-center ${compact ? 'basis-28 gap-2' : 'basis-48 gap-3'}`}
      >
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
            {compact ? null : <span className="w-5 text-sm text-fg-muted">{index + 1}</span>}
          </span>
        ) : null}
        {row.image === undefined ? null : <ListThumb src={row.image} fit={row.imageFit} />}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0">
            {onOpen === undefined ? (
              <span className="block text-sm break-words text-fg">
                <bdi>{row.label}</bdi>
              </span>
            ) : (
              <button
                type="button"
                data-control="open"
                aria-pressed={open}
                className="block text-start text-sm font-medium break-words text-fg underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus max-sm:min-h-11"
                onClick={() => onOpen(row.value)}
              >
                <bdi>{row.label}</bdi>
              </button>
            )}
            {path === undefined ? null : (
              <span className="block text-xs break-words text-fg-muted">{path}</span>
            )}
          </span>
          {row.note === undefined ? null : <Badge tone="attention">{row.note}</Badge>}
        </span>
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {controls?.(row.value)}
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
        {removable ? (
          <IconButton
            icon="x"
            label={t('remove', { name })}
            data-control="remove"
            disabled={disabled}
            className="max-sm:size-11"
            onClick={onRemove}
          />
        ) : null}
      </div>
      {body === undefined ? null : <div className="min-w-0 basis-full">{body(row.value)}</div>}
    </li>
  );
}
