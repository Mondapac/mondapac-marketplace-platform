'use client';

import { useId } from 'react';

export interface PeriodOption {
  readonly id: string;
  readonly label: string;
}

export interface PeriodSelectorProps {
  /** Names the group ("Period"). */
  readonly label: string;
  readonly options: readonly PeriodOption[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  /** What it is compared with and the clock it counts in ("vs previous 30 days · market time (AEDT)"). */
  readonly note?: string;
  /** Nothing to choose here now; `note` says why. */
  readonly disabled?: boolean;
}

/**
 * The period (or measure) switch of a dashboard ("Today, 7 days, 30 days, This month"): a radio
 * group drawn as segments from the sm width up, so arrow keys move the choice and the checked one
 * is announced; on a phone the same choice is a native select (as tall as the other controls of the header, the system picker).
 */
export function PeriodSelector({
  label,
  options,
  value,
  onChange,
  note,
  disabled = false,
}: PeriodSelectorProps) {
  const name = useId();
  const noteId = `${name}-note`;
  const reason = disabled && note !== undefined ? { 'aria-describedby': noteId } : {};
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="block w-full sm:hidden">
        <span className="sr-only">{label}</span>
        <select
          value={value}
          disabled={disabled}
          {...reason}
          onChange={(e) => onChange(e.target.value)}
          data-measure-select=""
          className="h-(--mp-size-control) w-full rounded-md border border-line-control bg-surface px-3 text-sm font-medium text-fg focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60"
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset
        disabled={disabled}
        {...reason}
        className="hidden min-w-0 disabled:opacity-60 sm:block"
      >
        <legend className="sr-only">{label}</legend>
        <div className="inline-flex h-(--mp-size-control) max-w-full overflow-x-auto rounded-md border border-line-control bg-surface p-0.5">
          {options.map((option) => (
            <label key={option.id} className="relative flex shrink-0">
              <input
                type="radio"
                name={name}
                value={option.id}
                checked={option.id === value}
                onChange={() => onChange(option.id)}
                className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              />
              <span className="flex h-full items-center whitespace-nowrap rounded-sm px-3 text-sm font-medium text-fg-secondary peer-checked:bg-selected peer-checked:font-semibold peer-checked:text-fg peer-checked:shadow-[inset_0_0_0_1px_var(--mp-color-border-control)] peer-focus-visible:outline-2 peer-focus-visible:outline-focus">
                {option.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {note === undefined ? null : (
        <p id={noteId} className="w-full text-xs text-fg-muted sm:w-auto">
          {note}
        </p>
      )}
    </div>
  );
}
