'use client';

import { useId, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  /** Options with the same group label sit together under that label (a native optgroup). */
  readonly group?: string;
}

export interface SelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'aria-describedby' | 'aria-invalid' | 'children'
> {
  readonly label: string;
  readonly options: readonly SelectOption[];
  /** Text of the empty first option, when the field starts with no choice. */
  readonly placeholder?: string;
  readonly help?: ReactNode;
  readonly error?: string | undefined;
  /** The id of a text elsewhere on the page that explains the field, such as why it is off. */
  readonly describedBy?: string | undefined;
  /** Keeps the label for screen readers only: a field in a table whose column header names it. */
  readonly hideLabel?: boolean;
  /** The select element, for a caller that moves focus to it. */
  readonly ref?: Ref<HTMLSelectElement>;
}

/** A labelled native select with help and error text wired through aria-describedby. */
export function Select({
  label,
  options,
  placeholder,
  help,
  error,
  describedBy: explainedBy,
  hideLabel = false,
  className,
  ...rest
}: SelectProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : null, error ? errorId : null, explainedBy]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-sm font-medium text-fg'}>
        {label}
      </label>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={[
          'h-(--mp-size-control) w-full rounded-md border bg-surface px-3 text-fg disabled:cursor-not-allowed disabled:opacity-60',
          error ? 'border-critical-solid' : 'border-line-input',
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      >
        {placeholder === undefined ? null : <option value="">{placeholder}</option>}
        {optionsIn(options).map((entry) =>
          entry.group === undefined ? (
            <OptionItem key={entry.options[0]!.value} option={entry.options[0]!} />
          ) : (
            <optgroup key={`group:${entry.group}`} label={entry.group}>
              {entry.options.map((option) => (
                <OptionItem key={option.value} option={option} />
              ))}
            </optgroup>
          ),
        )}
      </select>
      {help ? (
        <p id={helpId} className="text-sm text-fg-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-critical-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function OptionItem({ option }: { readonly option: SelectOption }) {
  return (
    <option value={option.value} disabled={option.disabled}>
      {option.label}
    </option>
  );
}

/** The options in order, those of one group together at the place of the group's first option. */
function optionsIn(
  options: readonly SelectOption[],
): { readonly group: string | undefined; readonly options: SelectOption[] }[] {
  const entries: { group: string | undefined; options: SelectOption[] }[] = [];
  for (const option of options) {
    const into =
      option.group === undefined
        ? undefined
        : entries.find((entry) => entry.group === option.group);
    if (into !== undefined) into.options.push(option);
    else entries.push({ group: option.group, options: [option] });
  }
  return entries;
}
