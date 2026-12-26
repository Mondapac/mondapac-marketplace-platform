'use client';

import { useId, type ReactNode } from 'react';

export interface RadioOption {
  readonly value: string;
  readonly label: string;
  /** Shown under the label and read with it. */
  readonly help?: string;
  readonly disabled?: boolean;
}

export interface RadioGroupProps {
  /** The question the group answers; the fieldset's legend. */
  readonly legend: string;
  readonly name: string;
  /** The chosen value; an empty string when none is chosen. */
  readonly value: string;
  readonly options: readonly RadioOption[];
  readonly onChange: (value: string) => void;
  /** Disables the whole group (a save in flight). */
  readonly disabled?: boolean;
  /** A note under the options, read with the group. */
  readonly note?: ReactNode;
  /** Error text under the options; the first option then says it is invalid, so a form can focus it. */
  readonly error?: string | undefined;
  /** Short answers side by side, each a bordered box that is pressed as a whole (Yes and No). */
  readonly boxed?: boolean;
  /** Id of text outside the group that describes it; read before the note. */
  readonly describedBy?: string;
}

/**
 * One choice out of a few, as a fieldset with a legend. Each row is at least 44px high and its
 * whole row is the click target; colours come from tokens only. `boxed` is for two short answers.
 */
export function RadioGroup({
  legend,
  name,
  value,
  options,
  onChange,
  disabled = false,
  note,
  error,
  boxed = false,
  describedBy: describedByOutside,
}: RadioGroupProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const describedBy = [
    describedByOutside ?? null,
    note === undefined || note === null ? null : noteId,
    error ? errorId : null,
  ]
    .filter(Boolean)
    .join(' ');
  const rows = options.map((option, index) => {
    const inputId = `${id}-${index}`;
    const off = disabled || option.disabled === true;
    const helpId = `${inputId}-help`;
    return (
      <div
        key={option.value}
        className={`flex items-center gap-3 ${boxed ? `relative min-h-(--mp-size-control) rounded-md border bg-surface px-3 has-checked:border-accent has-checked:bg-selected has-checked:inset-ring has-checked:inset-ring-accent ${error ? 'border-critical-solid' : 'border-line-input'}` : 'min-h-(--mp-size-control-sm)'}`}
      >
        <input
          id={inputId}
          type="radio"
          name={name}
          value={option.value}
          checked={value === option.value}
          disabled={off}
          aria-invalid={error && index === 0 ? true : undefined}
          aria-describedby={
            [option.help === undefined ? null : helpId, error && index === 0 ? errorId : null]
              .filter(Boolean)
              .join(' ') || undefined
          }
          className="size-5 shrink-0 accent-accent disabled:cursor-not-allowed"
          onChange={() => onChange(option.value)}
        />
        <div className={`flex flex-col ${boxed ? 'py-1' : 'py-2'}`}>
          <label
            htmlFor={inputId}
            className={`text-fg ${off ? 'cursor-not-allowed text-fg-muted' : 'cursor-pointer'} ${boxed ? 'after:absolute after:inset-0' : ''}`}
          >
            {option.label}
          </label>
          {option.help === undefined ? null : (
            <p id={helpId} className="text-sm text-fg-muted">
              {option.help}
            </p>
          )}
        </div>
      </div>
    );
  });
  return (
    <fieldset className="flex flex-col gap-1" aria-describedby={describedBy || undefined}>
      <legend className="mb-1 text-sm font-medium text-fg">{legend}</legend>
      {boxed ? <div className="grid grid-cols-2 gap-3">{rows}</div> : rows}
      {note === undefined || note === null ? null : (
        <div id={noteId} className="text-sm text-fg-muted">
          {note}
        </div>
      )}
      {error ? (
        <p id={errorId} className="text-sm text-critical-fg">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
