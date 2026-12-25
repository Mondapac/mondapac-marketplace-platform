'use client';

import { useRef } from 'react';
import { Icon } from '../icon/icon.tsx';

export interface ChoiceChipOption {
  readonly value: string;
  readonly label: string;
}

export interface ChoiceChipsProps {
  /** The accessible name of the group, e.g. "Setting". */
  readonly label: string;
  readonly value: string;
  readonly options: readonly ChoiceChipOption[];
  readonly onChange: (value: string) => void;
  /** Wraps on phones too, for a few choices that must all be seen, such as in a dialog. */
  readonly wrap?: boolean;
}

/**
 * One choice among several, drawn as chips (a settings history's "which setting"). A WAI-ARIA
 * radio group, as {@link SegmentedControl} is but for any number of choices: the chosen chip is
 * the one tab stop and carries a check, the arrow keys move and choose, Home and End go to the
 * ends. The chips wrap on a wide screen and scroll in one row on a phone, unless `wrap` is set.
 */
export function ChoiceChips({ label, value, options, onChange, wrap = false }: ChoiceChipsProps) {
  const group = useRef<HTMLDivElement>(null);
  const chosen = options.findIndex((option) => option.value === value);
  const tabStop = chosen >= 0 ? chosen : 0;

  function choose(index: number) {
    const at = (index + options.length) % options.length;
    const option = options[at];
    if (option === undefined) return;
    onChange(option.value);
    const chip = group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[at];
    chip?.focus();
    chip?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={`flex gap-2 ${wrap ? 'flex-wrap' : 'max-sm:overflow-x-auto max-sm:pb-1 sm:flex-wrap'}`}
    >
      {options.map((option, index) => {
        const on = index === chosen;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={index === tabStop ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
              const next = rtl ? 'ArrowLeft' : 'ArrowRight';
              const previous = rtl ? 'ArrowRight' : 'ArrowLeft';
              let target: number | null = null;
              if (event.key === next || event.key === 'ArrowDown') target = index + 1;
              else if (event.key === previous || event.key === 'ArrowUp') target = index - 1;
              else if (event.key === 'Home') target = 0;
              else if (event.key === 'End') target = options.length - 1;
              if (target === null) return;
              event.preventDefault();
              choose(target);
            }}
            className={`inline-flex min-h-(--mp-size-control) shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
              on
                ? 'border-accent bg-selected font-medium text-link'
                : 'border-line bg-surface text-fg hover:bg-muted'
            }`}
          >
            {on ? <Icon name="check" /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
