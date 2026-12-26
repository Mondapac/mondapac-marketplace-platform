'use client';

import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { inputRowDirection } from './input-direction.ts';

export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'aria-describedby' | 'aria-invalid'
> {
  readonly label: string;
  /** Keeps the label for screen readers only: one of several short fields a group label names. */
  readonly hideFieldLabel?: boolean;
  /** Help text under the input. */
  readonly help?: ReactNode;
  /** Error text; setting it marks the field invalid. */
  readonly error?: string | undefined;
  /** Marks the field invalid when its error is said outside it (`describedBy` then names that text). */
  readonly invalid?: boolean;
  /** Fixed text before the value, shown inside the control (a storefront address). Left-to-right. */
  readonly prefix?: string;
  /** With a prefix: one soft, shadowed frame round prefix and input together (a price box); the focus ring goes round the whole frame. */
  readonly framedPrefix?: boolean;
  /** With a prefix: where the field is narrow (under 384 px) it gets a line of its own above the input, so a long one leaves the value its whole width. */
  readonly stackedPrefix?: boolean;
  /** A status line under the control (a `FieldStatus`); it is part of the field's description. */
  readonly status?: ReactNode;
  /** Marks the label "(optional)"; the text is the Market-neutral word from the caller. */
  readonly optionalLabel?: string;
  /** A control at the end of the label row (the "Write with AI" button); it is not part of the label. */
  readonly headAction?: ReactNode;
  /** Password fields get a show/hide toggle; these are its labels. */
  readonly showLabel?: string;
  readonly hideLabel?: string;
  /** Id of text outside the field that describes it (a step's instructions); read before help. */
  readonly describedBy?: string;
  /** Announces the error text as it appears (`role="alert"`): for a form that shows its errors after Apply. */
  readonly announceError?: boolean;
}

/** A labelled input with help and error text wired through aria-describedby (WCAG 2.2 AA). */
export function TextField({
  label,
  hideFieldLabel = false,
  help,
  error,
  invalid = false,
  showLabel,
  hideLabel,
  prefix,
  framedPrefix = false,
  stackedPrefix = false,
  status,
  optionalLabel,
  headAction,
  describedBy: describedByOutside,
  announceError = false,
  type = 'text',
  className,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const statusId = `${id}-status`;
  const [revealed, setRevealed] = useState(false);
  const bad = invalid || Boolean(error);
  const isPassword = type === 'password' && showLabel !== undefined && hideLabel !== undefined;
  const describedBy = [
    describedByOutside ?? null,
    help ? helpId : null,
    status ? statusId : null,
    error ? errorId : null,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={`flex flex-col gap-1.5 ${prefix && stackedPrefix ? '@container' : ''}`}>
      {headAction ? (
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id} className="text-sm font-medium text-fg">
            {label}
            {optionalLabel ? (
              <span className="font-normal text-fg-muted"> ({optionalLabel})</span>
            ) : null}
          </label>
          {headAction}
        </div>
      ) : (
        <label htmlFor={id} className={hideFieldLabel ? 'sr-only' : 'text-sm font-medium text-fg'}>
          {label}
          {optionalLabel ? (
            <span className="font-normal text-fg-muted"> ({optionalLabel})</span>
          ) : null}
        </label>
      )}
      <div
        {...inputRowDirection(type, prefix)}
        className={
          prefix && framedPrefix
            ? [
                'relative flex items-center overflow-hidden rounded-md border bg-surface shadow-sm',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
                bad ? 'border-critical-solid' : 'border-line-input',
              ].join(' ')
            : prefix && stackedPrefix
              ? 'relative flex flex-col @sm:flex-row @sm:items-center'
              : 'relative flex items-center'
        }
      >
        {prefix && framedPrefix ? (
          <span className="flex h-(--mp-size-control) items-center border-e border-line bg-subtle px-3 text-fg-muted">
            {prefix}
          </span>
        ) : prefix ? (
          <span
            className={
              stackedPrefix
                ? 'flex min-h-(--mp-size-control-sm) items-center rounded-t-md border border-b-0 border-line-input bg-subtle px-3 break-all text-fg-muted @sm:h-(--mp-size-control) @sm:rounded-s-md @sm:rounded-e-none @sm:border-e-0 @sm:border-b @sm:break-normal'
                : 'flex h-(--mp-size-control) items-center rounded-s-md border border-e-0 border-line-input bg-subtle px-3 text-fg-muted'
            }
          >
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          type={isPassword && revealed ? 'text' : type}
          aria-invalid={bad ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={[
            'h-(--mp-size-control) w-full min-w-0 bg-surface px-3 text-fg read-only:bg-subtle',
            prefix && framedPrefix
              ? 'border-0 focus-visible:outline-none'
              : [
                  'border',
                  prefix
                    ? stackedPrefix
                      ? 'shrink-0 rounded-b-md @sm:shrink @sm:rounded-s-none @sm:rounded-e-md'
                      : 'rounded-e-md'
                    : 'rounded-md',
                  bad ? 'border-critical-solid' : 'border-line-input',
                ].join(' '),
            // Room for the longest label ("Hide password"), so a long password never runs under it.
            isPassword ? 'pe-36' : '',
            className ?? '',
          ]
            .filter(Boolean)
            .join(' ')}
          {...rest}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            aria-controls={id}
            className="absolute inset-y-0 end-0 px-3 text-sm font-medium text-link"
          >
            {revealed ? hideLabel : showLabel}
          </button>
        ) : null}
      </div>
      {help ? (
        <p id={helpId} className="text-sm text-fg-muted">
          {help}
        </p>
      ) : null}
      {status ? <div id={statusId}>{status}</div> : null}
      {error ? (
        <p
          id={errorId}
          {...(announceError ? { role: 'alert' } : {})}
          className="text-sm text-critical-fg"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
