'use client';

import { useId, type ReactNode } from 'react';

export interface IconChoiceOption {
  readonly value: string;
  /** The icon's name; read by screen readers and shown under the shape. */
  readonly label: string;
  /** The drawn shape; absent draws the label alone (the "None" choice). */
  readonly glyph?: ReactNode;
}

export interface IconChoiceGridProps {
  /** The question the group answers; the fieldset's legend. */
  readonly legend: string;
  readonly name: string;
  readonly value: string;
  readonly options: readonly IconChoiceOption[];
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
  /** Shown under the grid and read with the group. */
  readonly help?: string;
  /** What is wrong with the choice; read with the group and shown under the grid. */
  readonly error?: string | undefined;
  /** A `data-field` name, so a form summary can move the focus to the group. */
  readonly fieldName?: string;
  /** Bigger tiles, for artwork that does not read at icon size (a certificate seal). */
  readonly large?: boolean;
  /** Tiles for wide pictures (8:3): the drawing fills the width of its tile. */
  readonly wide?: boolean;
}

/**
 * One choice out of many icons, shown as a grid of tiles so the shapes can be compared. Native
 * radio inputs under the tiles: one tab stop, the arrow keys move and choose, and a screen reader
 * hears the name. The chosen tile is outlined and carries a ring, not colour alone.
 */
export function IconChoiceGrid({
  legend,
  name,
  value,
  options,
  onChange,
  disabled = false,
  help,
  error,
  fieldName,
  large = false,
  wide = false,
}: IconChoiceGridProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help === undefined ? null : helpId, error ? errorId : null]
    .filter(Boolean)
    .join(' ');
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
      disabled={disabled}
      aria-describedby={describedBy === '' ? undefined : describedBy}
      aria-invalid={error ? true : undefined}
      {...(fieldName === undefined ? {} : { 'data-field': fieldName, tabIndex: -1 })}
    >
      <legend className="mb-1 text-sm font-medium text-fg">{legend}</legend>
      <div
        className={`grid gap-2 ${
          wide
            ? 'grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]'
            : 'grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))]'
        }`}
      >
        {options.map((option, index) => {
          const inputId = `${id}-${index}`;
          const on = option.value === value;
          return (
            <div key={option.value} className="relative flex">
              <input
                id={inputId}
                type="radio"
                name={name}
                value={option.value}
                checked={on}
                className="peer sr-only"
                onChange={() => onChange(option.value)}
              />
              <label
                htmlFor={inputId}
                className={`flex min-h-20 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-center text-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus peer-disabled:cursor-not-allowed peer-disabled:text-fg-muted ${
                  on
                    ? 'border-accent bg-selected font-medium text-link ring-1 ring-accent'
                    : 'border-line bg-surface text-fg hover:bg-muted'
                }`}
              >
                {option.glyph === undefined ? null : (
                  <span
                    className={`flex items-center justify-center ${
                      wide
                        ? 'aspect-[8/3] w-full overflow-hidden rounded-sm'
                        : large
                          ? 'h-14 w-14 [&_svg]:h-14 [&_svg]:w-auto'
                          : 'size-7 [&>svg]:size-6'
                    }`}
                  >
                    {option.glyph}
                  </span>
                )}
                <span className="break-words">{option.label}</span>
              </label>
            </div>
          );
        })}
      </div>
      {help === undefined ? null : (
        <p id={helpId} className="text-sm text-fg-muted">
          {help}
        </p>
      )}
      {error ? (
        <p id={errorId} className="text-sm text-critical-fg">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
