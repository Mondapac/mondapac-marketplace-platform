'use client';

import { useId, useLayoutEffect, useRef } from 'react';
import type { ServiceArea } from '../storefront/types.ts';

// The checkout's text field: a label, the input and its hint or error.

/** The postcode keyboard: text (letters and spaces allowed) unless the market's config says numeric. */
export function postcodeKeyboard(area: ServiceArea): 'numeric' | 'text' {
  return area.postcodeInput === 'numeric' ? 'numeric' : 'text';
}

export function Field({
  label,
  hint,
  error,
  value,
  onText,
  onLeave,
  readOnly = false,
  required = false,
  type = 'text',
  autoComplete,
  inputMode,
  focusKey,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string | undefined;
  readonly value?: string;
  readonly onText?: (text: string) => void;
  readonly onLeave?: () => void;
  readonly readOnly?: boolean;
  readonly required?: boolean;
  readonly type?: string;
  readonly autoComplete?: string;
  readonly inputMode?: 'tel' | 'numeric' | 'text' | 'email';
  /** The field takes the focus when this changes to a value (the next field after a pick). */
  readonly focusKey?: string | undefined;
}) {
  const id = useId();
  const help = error ?? hint;
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (focusKey !== undefined) ref.current?.focus();
  }, [focusKey]);
  return (
    <div className={error ? 'fld bad' : 'fld'}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={ref}
        type={type}
        autoComplete={autoComplete}
        inputMode={inputMode}
        readOnly={readOnly}
        required={required || undefined}
        aria-invalid={error ? true : undefined}
        onBlur={onLeave}
        aria-describedby={help ? `${id}-help` : undefined}
        {...(onText
          ? // On a right-to-left page an English value keeps its own order.
            { dir: value ? 'auto' : undefined }
          : {})}
        {...(onText
          ? { value: value ?? '', onChange: (event) => onText(event.target.value) }
          : value === undefined
            ? {}
            : { value })}
      />
      {error ? (
        <span className="err" id={`${id}-help`} role="alert">
          {error}
        </span>
      ) : hint ? (
        <small id={`${id}-help`}>{hint}</small>
      ) : null}
    </div>
  );
}
