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
import { IconButton, Menu, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { DragHandle } from '../../attributes/feature-set-dnd.tsx';
import { BlockFields } from './block-fields.tsx';
import {
  NEW_BLOCK_TYPES,
  TEXT_BLOCK_TYPES,
  changeType,
  duplicate,
  insertAt,
  isTextBlockType,
  newBlock,
  savedIndexOf,
  dropsText,
  type EditBlock,
  type NewBlockType,
  type TextBlockType,
} from './editor-model.ts';
import { LIMITS } from './types.ts';

/** The one toast of a deleted block: a newer delete replaces it (and its Undo). */
const DELETED_TOAST = 'blog-block-deleted';
/** The fields a block's focus goes to: its first typed or picked field. */
const FIELD = 'textarea, input, select, [role="combobox"], button[data-empty-focus]';
/** Blocks move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });
/**
 * On a pointer that hovers, the block bar and Add block show on hover and on keyboard focus (and
 * while their menu is open); on touch they always show.
 */
const REVEAL =
  'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100';

/**
 * The body of a post as a list of blocks (blog upgrade spec, section 6, sample 6). Every block has
 * a bar: a handle to drag it (mouse, touch, or the keyboard), its type (a text block's type can be
 * changed), Duplicate, a menu with Move up and Move down, and Delete. Alt+Up and Alt+Down move the
 * block the focus is in. "+ Add block" sits between every two blocks and at both ends, and typing
 * "/" in an empty paragraph offers the block types. A deleted block can be brought back with the
 * Undo of its message; the focus goes to the block before it.
 */
export function BlockEditor({
  blocks,
  onChange,
  disabled,
  reasonAt,
  canUpload,
  csrfToken,
  sellerField,
  offered = NEW_BLOCK_TYPES,
}: {
  readonly blocks: readonly EditBlock[];
  readonly onChange: (next: readonly EditBlock[]) => void;
  readonly disabled: boolean;
  /** The API's reason for a refused path like `body.2.text`, if any. */
  readonly reasonAt: (path: string) => string | undefined;
  /** The session holds `blog.media.edit`: the picker offers Upload. */
  readonly canUpload: boolean;
  readonly csrfToken: string;
  /**
   * The block types Add block and the "/" menu offer: a card type only when the session may read
   * what its picker lists. A card block already in the post stays either way.
   */
  readonly offered?: readonly NewBlockType[];
  /** The field of a seller card block (the shared seller picker). */
  readonly sellerField: (
    block: Extract<EditBlock, { type: 'seller_card' }>,
    set: (block: EditBlock) => void,
    error: string | undefined,
  ) => ReactNode;
}) {
  const t = useTranslations('blog.editor');
  const dndId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState('');
  // The blocks and state of the last render, for an Undo that comes later.
  const latest = useRef({ blocks, disabled, onChange });
  latest.current = { blocks, disabled, onChange };
  // Where the focus goes once the change is drawn: a block's field, a given element, or an Add.
  const pending = useRef<
    | { readonly kind: 'field'; readonly key: string }
    | { readonly kind: 'element'; readonly node: HTMLElement }
    | { readonly kind: 'add-end' }
    | null
  >(null);
  const full = blocks.length >= LIMITS.blocks;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useLayoutEffect(() => {
    const target = pending.current;
    if (target === null) return;
    pending.current = null;
    if (target.kind === 'element') {
      if (target.node.isConnected) target.node.focus();
      return;
    }
    if (target.kind === 'add-end') {
      list.current?.querySelector<HTMLElement>('[data-add="end"] button')?.focus();
      return;
    }
    const block = list.current?.querySelector<HTMLElement>(`[data-block="${target.key}"]`);
    // The block's own text (a heading's Text, a list's Items), else its first field.
    const field =
      block?.querySelector<HTMLElement>('[data-fields] [data-main]') ??
      block?.querySelector<HTMLElement>(`[data-fields] :is(${FIELD})`);
    (field ?? block?.querySelector<HTMLElement>('button'))?.focus();
  });

  const typeName = useCallback(
    (block: EditBlock) => t(`block.type.${block.type === 'kept' ? 'kept' : block.type}`),
    [t],
  );
  const nameAt = (index: number, next = blocks) => {
    const block = next[index];
    return block === undefined ? '' : t('block.name', { n: index + 1, type: typeName(block) });
  };

  const set = (index: number, block: EditBlock) =>
    onChange(blocks.map((entry, i) => (i === index ? block : entry)));

  const add = (at: number, type: NewBlockType) => {
    if (disabled || full) return;
    const block = newBlock(type);
    pending.current = { kind: 'field', key: block.key };
    setSaid(t('block.added', { n: at + 1, type: t(`block.type.${type}`) }));
    onChange(insertAt(blocks, at, block));
  };

  const move = (from: number, to: number, keepFocus: boolean) => {
    if (disabled || to < 0 || to >= blocks.length || from === to) return;
    const active = document.activeElement;
    if (keepFocus && active instanceof HTMLElement)
      pending.current = { kind: 'element', node: active };
    const next = arrayMove([...blocks], from, to);
    setSaid(t('block.moved', { name: typeName(blocks[from]!), n: to + 1, count: blocks.length }));
    onChange(next);
  };

  const removal = useConfirmRemove();
  const remove = (index: number) => {
    const removed = blocks[index];
    if (disabled || removed === undefined) return;
    const next = blocks.filter((_, i) => i !== index);
    const neighbour = next[index - 1] ?? next[index];
    pending.current =
      neighbour === undefined ? { kind: 'add-end' } : { kind: 'field', key: neighbour.key };
    // The message itself is announced (the toast region is live).
    onChange(next);
    toast.success(t('block.deleted'), {
      id: DELETED_TOAST,
      action: {
        label: t('block.undo'),
        onClick: () => {
          const now = latest.current;
          if (now.disabled || now.blocks.some((block) => block.key === removed.key)) return;
          pending.current = { kind: 'field', key: removed.key };
          setSaid(t('block.restored'));
          now.onChange(insertAt(now.blocks, index, removed));
        },
      },
    });
  };

  /**
   * Changes a text block's type. When the change drops typed text (a quote's speaker, a tip's
   * title, a list's line breaks in a heading), a message offers Undo, as a delete does.
   */
  const changeTypeAt = (index: number, type: TextBlockType) => {
    const before = blocks[index];
    if (before === undefined || disabled) return;
    const after = changeType(before, type);
    pending.current = { kind: 'field', key: before.key };
    setSaid(t('block.became', { n: index + 1, type: t(`block.type.${type}`) }));
    onChange(blocks.map((entry, i) => (i === index ? after : entry)));
    if (!dropsText(before, type)) return;
    toast.success(t('block.type-lost', { type: t(`block.type.${type}`) }), {
      id: DELETED_TOAST,
      action: {
        label: t('block.undo'),
        onClick: () => {
          const now = latest.current;
          const at = now.blocks.findIndex((entry) => entry.key === before.key);
          if (now.disabled || at < 0) return;
          pending.current = { kind: 'field', key: before.key };
          now.onChange(now.blocks.map((entry, i) => (i === at ? before : entry)));
        },
      },
    });
  };

  const onBlockKey = (index: number) => (event: KeyboardEvent<HTMLElement>) => {
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    move(index, index + (event.key === 'ArrowUp' ? -1 : 1), true);
  };

  /** The API names a block by its place in the saved body, which leaves blank blocks out. */
  const pathOf = (index: number): string | null => {
    const saved = savedIndexOf(blocks, index);
    return saved === null ? null : `content.body[${saved}]`;
  };
  const errorAt = (index: number): string | undefined => {
    const path = pathOf(index);
    return path === null || reasonAt(path) === undefined ? undefined : t('block.invalid');
  };
  const imageErrorAt = (index: number): string | undefined => {
    const path = pathOf(index);
    return path !== null && reasonAt(`${path}.imageId`) === 'not-found'
      ? t('block.image-not-found')
      : undefined;
  };

  const keys = blocks.map((block) => block.key);
  const placeOf = (id: unknown) => keys.indexOf(String(id)) + 1;
  const nameOfKey = (id: unknown) => {
    const block = blocks.find((entry) => entry.key === id);
    return block === undefined ? '' : typeName(block);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('block.drag.picked', { name: nameOfKey(active.id) }),
    onDragOver: ({ active, over }) =>
      over === null
        ? undefined
        : t('block.drag.over', {
            name: nameOfKey(active.id),
            n: placeOf(over.id),
            count: keys.length,
          }),
    onDragEnd: ({ active, over }) =>
      over === null
        ? t('block.drag.cancelled', { name: nameOfKey(active.id) })
        : t('block.moved', { name: nameOfKey(active.id), n: placeOf(over.id), count: keys.length }),
    onDragCancel: ({ active }) => t('block.drag.cancelled', { name: nameOfKey(active.id) }),
  };

  const addSlot = (at: number, end: boolean) =>
    disabled ? null : (
      <AddBlock
        key={`add-${at}`}
        end={end}
        full={full}
        label={at === 0 && !end ? t('add.first') : end ? t('add.end') : t('add.after', { n: at })}
        offered={offered}
        onAdd={(type) => add(at, type)}
      />
    );

  return (
    <div ref={list} className="flex flex-col gap-2">
      {removal.dialog}
      {blocks.length === 0 ? <p className="text-fg-muted">{t('body.empty')}</p> : null}
      {blocks.length > 0 ? addSlot(0, false) : null}
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[verticalOnly]}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t('block.drag.instructions') },
        }}
        onDragEnd={({ active, over }) => {
          const from = keys.indexOf(String(active.id));
          const to = over === null ? -1 : keys.indexOf(String(over.id));
          if (from < 0 || to < 0) return;
          move(from, to, false);
        }}
      >
        <SortableContext items={keys} strategy={verticalListSortingStrategy} disabled={disabled}>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {blocks.map((block, index) => (
              <SortableBlock
                key={block.key}
                block={block}
                index={index}
                count={blocks.length}
                name={nameAt(index)}
                disabled={disabled}
                full={full}
                onKeyDown={onBlockKey(index)}
                onType={(type) => changeTypeAt(index, type)}
                onDuplicate={() => {
                  if (full) return;
                  const next = duplicate(blocks, index);
                  pending.current = { kind: 'field', key: next[index + 1]!.key };
                  setSaid(t('block.duplicated', { n: index + 2 }));
                  onChange(next);
                }}
                onMove={(by) => move(index, index + by, true)}
                onDelete={() =>
                  removal.ask({
                    what: { name: t('block.name', { n: index + 1, type: typeName(block) }) },
                    effect: 'publish',
                    undo: true,
                    onConfirm: () => remove(index),
                  })
                }
                after={index < blocks.length - 1 ? addSlot(index + 1, false) : null}
              >
                <BlockFields
                  block={block}
                  set={(next) => set(index, next)}
                  disabled={disabled}
                  name={nameAt(index)}
                  error={errorAt(index)}
                  imageError={imageErrorAt(index)}
                  canUpload={canUpload}
                  csrfToken={csrfToken}
                  offered={offered}
                  onSlash={(type) => {
                    const next = newBlock(type);
                    pending.current = { kind: 'field', key: next.key };
                    setSaid(t('block.became', { n: index + 1, type: t(`block.type.${type}`) }));
                    set(index, next);
                  }}
                  sellerField={(seller) =>
                    sellerField(seller, (next) => set(index, next), errorAt(index))
                  }
                />
              </SortableBlock>
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      {addSlot(blocks.length, true)}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

/** One block: its bar and its fields, then the Add block that follows it. */
function SortableBlock({
  block,
  index,
  count,
  name,
  disabled,
  full,
  onKeyDown,
  onType,
  onDuplicate,
  onMove,
  onDelete,
  after,
  children,
}: {
  readonly block: EditBlock;
  readonly index: number;
  readonly count: number;
  readonly name: string;
  readonly disabled: boolean;
  readonly full: boolean;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onType: (type: (typeof TEXT_BLOCK_TYPES)[number]) => void;
  readonly onDuplicate: () => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onDelete: () => void;
  readonly after: ReactNode;
  readonly children: ReactNode;
}) {
  const t = useTranslations('blog.editor');
  const sortable = useSortable({ id: block.key, disabled });
  const n = index + 1;
  const typeLabel = t(`block.type.${block.type}`);
  return (
    <li
      ref={sortable.setNodeRef}
      data-block={block.key}
      aria-label={name}
      onKeyDown={onKeyDown}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={`flex flex-col gap-2 ${sortable.isDragging ? 'relative z-10' : ''}`}
    >
      <div
        className={`group flex flex-col gap-3 rounded-lg border bg-surface p-4 ${
          sortable.isDragging ? 'border-accent shadow-lg' : 'border-line focus-within:border-accent'
        }`}
      >
        <div className="flex items-center justify-between gap-1 sm:gap-2">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            {disabled || count < 2 ? null : (
              <DragHandle
                label={t('block.drag.handle', { n })}
                drag={{
                  setNodeRef: sortable.setNodeRef,
                  setHandleRef: sortable.setActivatorNodeRef,
                  style: {},
                  dragging: sortable.isDragging,
                  attributes: { ...sortable.attributes },
                  listeners: { ...sortable.listeners },
                }}
              />
            )}
            {disabled || !isTextBlockType(block.type) ? (
              <p className="m-0 text-sm font-medium text-fg-muted">{typeLabel}</p>
            ) : (
              <Menu
                label={t('block.change-type', { n, type: typeLabel })}
                text={typeLabel}
                width="narrow"
                align="start"
                items={TEXT_BLOCK_TYPES.map((type) => ({
                  id: type,
                  label: t(`block.type.${type}`),
                  checked: type === block.type,
                  onSelect: () => onType(type),
                }))}
              />
            )}
          </div>
          {disabled ? null : (
            <div className={`ms-auto flex shrink-0 items-center sm:gap-1 ${REVEAL}`}>
              <IconButton
                icon="copy"
                label={t('block.duplicate', { n })}
                disabled={full}
                onClick={onDuplicate}
              />
              <Menu
                label={t('block.more', { n })}
                items={[
                  {
                    id: 'up',
                    label: t('block.up', { n }),
                    icon: 'chevron-up',
                    disabled: index === 0,
                    onSelect: () => onMove(-1),
                  },
                  {
                    id: 'down',
                    label: t('block.down', { n }),
                    icon: 'chevron-down',
                    disabled: index === count - 1,
                    onSelect: () => onMove(1),
                  },
                ]}
              />
              <IconButton icon="trash" label={t('block.delete', { n })} onClick={onDelete} />
            </div>
          )}
        </div>
        <div data-fields="" className="flex flex-col gap-3">
          {children}
        </div>
      </div>
      {after}
    </li>
  );
}

/** "+ Add block": a menu of the block types, put at its place in the body. */
function AddBlock({
  label,
  end,
  full,
  offered,
  onAdd,
}: {
  readonly offered: readonly NewBlockType[];
  readonly label: string;
  /** The Add after the last block: always shown, the main way to add. */
  readonly end: boolean;
  readonly full: boolean;
  readonly onAdd: (type: NewBlockType) => void;
}) {
  const t = useTranslations('blog.editor');
  return (
    <div
      data-add={end ? 'end' : ''}
      className={`group flex items-center gap-2 ${end ? '' : 'min-h-(--mp-size-control-sm)'}`}
    >
      <div className={end ? '' : REVEAL}>
        <Menu
          label={label}
          text={t('add.label')}
          icon="plus"
          align="start"
          items={offered.map((type) => ({
            id: type,
            label: t(`block.type.${type}`),
            disabled: full,
            ...(full ? { reason: t('add.full', { max: LIMITS.blocks }) } : {}),
            onSelect: () => onAdd(type),
          }))}
        />
      </div>
      {end ? null : <span aria-hidden="true" className={`h-px flex-1 bg-line ${REVEAL}`} />}
    </div>
  );
}
