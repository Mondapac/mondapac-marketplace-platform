'use client';

import { useId, useRef } from 'react';

export interface SegmentedOption {
  readonly value: string;
  readonly label: string;
  /** `critical`: the segment is filled red when chosen (a value that must stand out, like "Contains"). */
  readonly tone?: 'critical';
  /** Not available now; it stays reachable by keyboard and reads `reason`. */
  readonly disabled?: boolean;
  /** Why the segment is not available, shown under the row. */
  readonly reason?: string;
}

export interface SegmentedControlProps {
  /** What the control sets; the accessible name of the group, e.g. "Requirement for Brand". */
  readonly label: string;
  readonly value: string;
  readonly options: readonly SegmentedOption[];
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
  /** Pointer hint on the group, such as why it is disabled. */
  readonly hint?: string;
  /** Taller segments (44px) for a touch screen. */
  readonly touch?: boolean;
  /** A line under the row, before the reasons of the disabled segments. */
  readonly note?: string;
  /** Extra classes for the group (its width, for example). */
  readonly className?: string;
}

/**
 * Two to four choices side by side, one chosen (a radio group drawn as joined buttons). WAI-ARIA
 * radio group: the chosen button is the one tab stop, the arrow keys move and choose, Home and End
 * go to the ends. Each segment is at least 40px high, so it is a touch target.
 */
export function SegmentedControl({
  label,
  value,
  options,
  onChange,
  disabled = false,
  hint,
  touch = false,
  note,
  className,
}: SegmentedControlProps) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const chosen = options.findIndex((option) => option.value === value);
  const tabStop = chosen >= 0 ? chosen : 0;

  function choose(index: number) {
    const option = options[(index + options.length) % options.length];
    if (option === undefined) return;
    if (option.disabled !== true) onChange(option.value);
    group.current
      ?.querySelectorAll<HTMLElement>('[role="radio"]')
      [(index + options.length) % options.length]?.focus();
  }

  const explained = options.some((option) => option.reason !== undefined && option.disabled);
  const row = (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      title={hint}
      aria-disabled={disabled || undefined}
      className={`inline-flex min-w-0 rounded-md border border-line bg-surface p-0.5 ${className ?? ''}`}
    >
      {options.map((option, index) => {
        const on = index === chosen;
        const off = option.disabled === true;
        const why = off && option.reason !== undefined ? `${id}-${index}` : undefined;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            aria-disabled={off || undefined}
            aria-describedby={why}
            tabIndex={index === tabStop ? 0 : -1}
            onClick={() => {
              if (!off) onChange(option.value);
            }}
            onKeyDown={(event) => {
              const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
              const next = rtl ? 'ArrowLeft' : 'ArrowRight';
              const previous = rtl ? 'ArrowRight' : 'ArrowLeft';
              if (event.key === next || event.key === 'ArrowDown') choose(index + 1);
              else if (event.key === previous || event.key === 'ArrowUp') choose(index - 1);
              else if (event.key === 'Home') choose(0);
              else if (event.key === 'End') choose(options.length - 1);
              else return;
              event.preventDefault();
            }}
            className={`${touch ? 'min-h-11' : 'min-h-10'} flex-1 rounded px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed ${
              on
                ? option.tone === 'critical'
                  ? 'bg-critical-solid text-on-accent'
                  : 'bg-accent text-on-accent'
                : off
                  ? 'cursor-not-allowed bg-muted/60 text-fg-muted'
                  : disabled
                    ? 'text-fg-muted'
                    : 'text-fg hover:bg-muted'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
  if (note === undefined && !explained) return row;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {row}
      <p className="text-xs text-fg-secondary">
        {note === undefined ? null : <span>{note} </span>}
        {options.map((option, index) =>
          option.disabled === true && option.reason !== undefined ? (
            <span key={option.value} id={`${id}-${index}`}>
              {option.reason}{' '}
            </span>
          ) : null,
        )}
      </p>
    </div>
  );
}
