'use client';

import { useRef, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from 'react';

const LENGTH = 6;

/** The digits of what was typed or pasted (spaces and dashes are allowed), at most six. */
const digitsOnly = (value: string): string => value.replace(/\D/gu, '').slice(0, LENGTH);

/**
 * Six separate boxes for the emailed code, one digit each, the same pattern as the admin and
 * seller code boxes. `value` is the digits typed so far; `onChange` gets them after every edit.
 * Typing advances, Backspace and the arrow keys move, and a paste or autofill of the whole code
 * fills the row from the first box. The row is always left-to-right and centred, in RTL too.
 */
export function CodeBoxes({
  value,
  onChange,
  label,
  digitLabel,
  invalid,
  describedBy,
  groupId,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly label: string;
  readonly digitLabel: (position: number, total: number) => string;
  readonly invalid: boolean;
  readonly describedBy: string;
  readonly groupId: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const cells = Array.from({ length: LENGTH }, (_, index) => value[index] ?? '');

  const focusBox = (index: number) => {
    const box = refs.current[Math.max(0, Math.min(LENGTH - 1, index))];
    box?.focus();
    box?.select();
  };

  /** Writes `typed` from box `start` on (a whole code lands from the first box). */
  const fill = (start: number, typed: string): number => {
    const from = typed.length >= LENGTH ? 0 : start;
    const next = [...cells];
    let index = from;
    for (const digit of typed.slice(0, LENGTH - from)) {
      next[index] = digit;
      index += 1;
    }
    onChange(next.join(''));
    return index;
  };

  const set = (index: number, digit: string) => {
    const next = [...cells];
    next[index] = digit;
    onChange(next.join(''));
  };

  const onInput = (index: number, event: ChangeEvent<HTMLInputElement>) => {
    let typed = digitsOnly(event.currentTarget.value);
    // A soft keyboard (Android) sends no key event: typing in a filled box gives two digits, and
    // only the new one (the last) is meant.
    if (cells[index] !== '' && typed.length === 2) typed = typed.slice(-1);
    if (typed === '') {
      set(index, '');
      return;
    }
    focusBox(fill(index, typed));
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Backspace') {
      event.preventDefault();
      if (cells[index] === '' && index > 0) {
        set(index - 1, '');
        focusBox(index - 1);
      } else set(index, '');
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusBox(index + 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusBox(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusBox(LENGTH - 1);
    } else if (/^\d$/u.test(event.key)) {
      event.preventDefault();
      focusBox(fill(index, event.key));
    }
  };

  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const typed = digitsOnly(event.clipboardData.getData('text'));
    if (typed !== '') focusBox(fill(index, typed));
  };

  return (
    <div role="group" aria-labelledby={`${groupId}-label`} aria-describedby={describedBy}>
      <span id={`${groupId}-label`} className="ac-code-label">
        {label}
      </span>
      <div dir="ltr" className="ac-code-row">
        {cells.map((digit, index) => (
          <input
            // The boxes are positional and never reorder.
            key={index}
            ref={(element) => {
              refs.current[index] = element;
            }}
            name={`code-${index + 1}`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            aria-label={digitLabel(index + 1, LENGTH)}
            aria-invalid={invalid ? true : undefined}
            value={digit}
            onChange={(event) => onInput(index, event)}
            onKeyDown={(event) => onKeyDown(index, event)}
            onPaste={(event) => onPaste(index, event)}
            onFocus={(event) => event.currentTarget.select()}
          />
        ))}
      </div>
    </div>
  );
}
