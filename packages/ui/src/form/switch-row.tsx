'use client';

import { useId } from 'react';
import { useKitWords } from '../words/kit-words.tsx';
import { Switch } from './switch.tsx';

export interface SwitchStateTextProps {
  /** The state in words beside the switch when on. Default "On". */
  readonly onText?: string;
  /** The state in words beside the switch when off. Default "Off". */
  readonly offText?: string;
}

export interface SwitchRowProps extends SwitchStateTextProps {
  readonly label: string;
  readonly help?: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** The value differs from the saved one: the switch gets the attention ring. */
  readonly changed?: boolean;
  /**
   * For a form read with `FormData`: a hidden input with this name is rendered while the switch
   * is on, as a checked checkbox would be, so what the form submits does not change.
   */
  readonly name?: string;
  /** The hidden input's value while on. Default "on", the value of a checked checkbox. */
  readonly value?: string;
  /** A small note under the help, for example "Saves at once" on a switch beside a Save bar. */
  readonly caption?: string;
}

/** Ring that marks a draft value; the same token the setting inputs use. */
export const SWITCH_CHANGED_RING = 'outline-2 outline-offset-2 outline-attention-solid';

/**
 * Larger touch target (44 px) without changing the 44 x 24 look: the switch grows an invisible
 * hit area. The row itself reserves the space, so rows never overlap.
 */
export const SWITCH_HIT_AREA =
  "relative max-lg:after:absolute max-lg:after:-inset-x-1 max-lg:after:-inset-y-2.5 max-lg:after:content-['']";

/** The state in words, always shown next to a switch. */
export function SwitchStateText({
  checked,
  onText,
  offText,
}: SwitchStateTextProps & {
  readonly checked: boolean;
}) {
  const words = useKitWords();
  return (
    <span aria-hidden="true" className="min-w-8 text-sm text-fg-secondary">
      {checked ? (onText ?? words.on) : (offText ?? words.off)}
    </span>
  );
}

/**
 * One on/off property in a form or dialog: label and help on the start side, the switch with its
 * state text on the end side. The label is a real label for the switch; help is tied to it with
 * aria-describedby. It never saves by itself: the caller decides, as for any other field.
 */
export function SwitchRow({
  label,
  help,
  checked,
  onCheckedChange,
  disabled,
  changed = false,
  name,
  value = 'on',
  caption,
  onText,
  offText,
}: SwitchRowProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const captionId = `${id}-caption`;
  const describedBy = [help ? helpId : null, caption ? captionId : null].filter(Boolean).join(' ');
  return (
    <div className="flex items-start justify-between gap-4 max-lg:min-h-11">
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {label}
        </label>
        {help ? (
          <p id={helpId} className="text-sm text-fg-muted">
            {help}
          </p>
        ) : null}
        {caption ? (
          <p id={captionId} className="text-xs text-fg-muted">
            {caption}
          </p>
        ) : null}
      </div>
      <span className="inline-flex shrink-0 items-center gap-2 pt-0.5">
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
          aria-describedby={describedBy || undefined}
          className={`${SWITCH_HIT_AREA} ${changed ? SWITCH_CHANGED_RING : ''}`}
        />
        <SwitchStateText checked={checked} onText={onText} offText={offText} />
        {name !== undefined && checked ? <input type="hidden" name={name} value={value} /> : null}
      </span>
    </div>
  );
}
