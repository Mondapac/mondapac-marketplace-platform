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
}: IconChoiceGridProps) {
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
      disabled={disabled}
      aria-describedby={help === undefined ? undefined : helpId}
    >
      <legend className="mb-1 text-sm font-medium text-fg">{legend}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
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
                  <span className="flex size-7 items-center justify-center [&>svg]:size-6">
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
    </fieldset>
  );
}
