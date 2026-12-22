'use client';

import { Badge, IconButton, ListThumb } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type RefObject } from 'react';

/** One picked thing as its row shows it. */
export interface PickedRow {
  readonly id: string;
  readonly name: string;
  /** Its picture's URL, or null for the package tile. */
  readonly image: string | null;
  /** Why buyers do not see it now, for example "No seller yet". */
  readonly note?: string | undefined;
}

type Control = 'up' | 'down' | 'remove';

/**
 * The picked things of a picker field, one row each: number (when `ordered`), picture, name and
 * icon buttons to move and remove it. Each move is announced; focus stays on the moved row, and
 * goes to the next row (or to `emptyFocus`) after a removal.
 */
export function PickedList({
  rows,
  ordered,
  disabled,
  onChange,
  emptyFocus,
}: {
  readonly rows: readonly PickedRow[];
  readonly ordered: boolean;
  readonly disabled: boolean;
  readonly onChange: (ids: string[]) => void;
  /** Takes the focus when the last row is removed. */
  readonly emptyFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('content.showcases.editor.items');
  const list = useRef<HTMLOListElement>(null);
  const [said, setSaid] = useState('');
  const pending = useRef<{ readonly id: string | null; readonly control: Control } | null>(null);
  const ids = rows.map((row) => row.id);
  const key = ids.join(',');

  useEffect(() => {
    const target = pending.current;
    // A caller that saves each change disables the list meanwhile: focus waits until it is back.
    if (target === null || disabled) return;
    pending.current = null;
    if (target.id === null) {
      emptyFocus.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
      return;
    }
    const buttons = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>(`[data-row="${target.id}"] button`) ??
        []),
    ];
    const wanted = buttons.find((button) => button.dataset['control'] === target.control);
    // At either end the button used is off: the other one of the row takes the focus.
    (wanted?.disabled === false ? wanted : buttons.find((button) => !button.disabled))?.focus();
  }, [key, disabled, emptyFocus]);

  const move = (index: number, by: -1 | 1) => {
    const row = rows[index];
    if (row === undefined) return;
    const next = [...ids];
    next.splice(index, 1);
    next.splice(index + by, 0, row.id);
    pending.current = { id: row.id, control: by === -1 ? 'up' : 'down' };
    setSaid(t('moved', { name: row.name, position: index + by + 1, count: ids.length }));
    onChange(next);
  };
  const remove = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    pending.current = { id: ids[index + 1] ?? ids[index - 1] ?? null, control: 'remove' };
    setSaid(t('removed', { name: row.name }));
    onChange(ids.filter((id) => id !== row.id));
  };

  return (
    <>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ol ref={list} className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map((row, index) => (
            <li
              key={row.id}
              data-row={row.id}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface px-3 py-1.5"
            >
              {/* At least 12rem for the name: on a phone the buttons move to a line of their own. */}
              <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                {ordered ? (
                  <span className="w-5 shrink-0 text-sm text-fg-muted">{index + 1}</span>
                ) : null}
                <ListThumb src={row.image} />
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="min-w-0 text-sm break-words text-fg">{row.name}</span>
                  {row.note === undefined ? null : <Badge tone="attention">{row.note}</Badge>}
                </span>
              </div>
              <div className="ms-auto flex shrink-0 gap-1">
                {ordered ? (
                  <>
                    <IconButton
                      icon="chevron-up"
                      label={t('up', { name: row.name })}
                      data-control="up"
                      disabled={disabled || index === 0}
                      className="max-sm:size-11"
                      onClick={() => move(index, -1)}
                    />
                    <IconButton
                      icon="chevron-down"
                      label={t('down', { name: row.name })}
                      data-control="down"
                      disabled={disabled || index === rows.length - 1}
                      className="max-sm:size-11"
                      onClick={() => move(index, 1)}
                    />
                  </>
                ) : null}
                <IconButton
                  icon="x"
                  label={t('remove', { name: row.name })}
                  data-control="remove"
                  disabled={disabled}
                  className="max-sm:size-11"
                  onClick={() => remove(index)}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
}
