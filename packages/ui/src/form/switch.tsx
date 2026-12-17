'use client';

import type { ButtonHTMLAttributes } from 'react';

export interface SwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'role' | 'aria-checked' | 'onChange' | 'children'
> {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  /** Names the switch for assistive technology when no visible label is tied to it. */
  readonly 'aria-label'?: string;
  /** The id of the text that names it (a visible label or heading). */
  readonly 'aria-labelledby'?: string;
}

/**
 * The one control for an on/off state (docs/design/boolean-controls.md). A button with
 * `role="switch"`: Space and Enter toggle it. The knob sits at the start edge when off and the end
 * edge when on, so it follows the writing direction. It does not decide when the change is saved:
 * on a page or dialog with a Save button the caller keeps the value as a draft (changed ring,
 * counted by the SaveBar, undone by Discard); only a control with no Save button saves at once.
 * Use `SettingSwitch` in a settings row and `SwitchRow` in a form; use this bare one only where
 * the label is somewhere else (a table cell, with `aria-label`).
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled,
  className,
  type = 'button',
  ...rest
}: SwitchProps) {
  return (
    <button
      type={type}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={[
        'inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'justify-end bg-accent' : 'justify-start bg-fg-muted',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      <span aria-hidden="true" className="size-5 rounded-full bg-surface shadow-sm" />
    </button>
  );
}
