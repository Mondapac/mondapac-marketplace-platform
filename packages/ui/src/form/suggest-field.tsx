'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { TextField } from './text-field.tsx';
import { useKitWords } from '../words/kit-words.tsx';

/** One suggestion under a {@link SuggestField}: the text it puts in the field and a short note. */
export interface SuggestOption {
  readonly value: string;
  readonly label: string;
  /** A second line (for example "Also written as Acmeo"). */
  readonly description?: string;
}

export interface SuggestFieldProps {
  readonly label: string;
  readonly name?: string;
  /** The text in the field: any text, picked from the list or typed. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The suggestions for the text now in the field (the caller searches, debounced). */
  readonly options: readonly SuggestOption[];
  /** Called with the text whenever it changes and when the field gets focus. */
  readonly onSearch?: (text: string) => void;
  /** A suggestion was picked; `onChange` has its value too. */
  readonly onPick?: (option: SuggestOption) => void;
  readonly loading?: boolean;
  /** The list heading row, for example "Brands in the list". */
  readonly listLabel?: string;
  readonly loadingLabel?: string;
  readonly help?: ReactNode;
  readonly error?: string | undefined;
  /** A status line under the field (a `FieldStatus`). */
  readonly status?: ReactNode;
  readonly optionalLabel?: string;
  readonly disabled?: boolean;
  readonly maxLength?: number;
}

/**
 * A text field that offers suggestions as the user types and still takes any text (WAI-ARIA
 * combobox with list autocomplete): arrows move through the list, Enter picks, Escape closes, and
 * typing keeps the text as it is. Used where a free text should preferably be one of a known list
 * (the product form's Brand field, brands v2 phase 4).
 */
export function SuggestField({
  label,
  name,
  value,
  onChange,
  options,
  onSearch,
  onPick,
  loading = false,
  listLabel,
  loadingLabel,
  help,
  error,
  status,
  optionalLabel,
  disabled = false,
  maxLength,
}: SuggestFieldProps) {
  const words = useKitWords();
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const showList = open && !disabled && (loading || options.length > 0);
  const root = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | undefined>(undefined);

  // The list opens right under the input, over the help and status lines.
  useLayoutEffect(() => {
    if (!showList) return;
    const box = root.current;
    const input = box?.querySelector('input');
    if (box && input) {
      setTop(input.getBoundingClientRect().bottom - box.getBoundingClientRect().top + 4);
    }
  }, [showList]);

  function pick(option: SuggestOption) {
    onChange(option.value);
    onPick?.(option);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        onSearch?.(value);
      }
      if (options.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) =>
        current === -1
          ? step === 1
            ? 0
            : options.length - 1
          : (current + step + options.length) % options.length,
      );
    } else if (event.key === 'Enter' && showList && active >= 0 && options[active]) {
      event.preventDefault();
      pick(options[active]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div ref={root} className="relative">
      <TextField
        label={label}
        {...(name === undefined ? {} : { name })}
        value={value}
        help={help}
        error={error}
        status={status}
        {...(optionalLabel === undefined ? {} : { optionalLabel })}
        {...(maxLength === undefined ? {} : { maxLength })}
        disabled={disabled}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={
          showList && active >= 0 && active < options.length ? `${id}-opt-${active}` : undefined
        }
        onChange={(event) => {
          onChange(event.target.value);
          onSearch?.(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          setOpen(true);
          onSearch?.(value);
        }}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      <div
        id={listId}
        role="listbox"
        aria-label={listLabel ?? label}
        hidden={!showList}
        style={top === undefined ? undefined : { top }}
        className="absolute inset-x-0 z-30 max-h-72 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg"
      >
        {loading && options.length === 0 ? (
          <p role="status" className="px-4 py-3 text-sm text-fg-muted">
            {loadingLabel ?? words.loading}
          </p>
        ) : null}
        {options.map((option, index) => (
          <div
            key={`${option.value}-${index}`}
            id={`${id}-opt-${index}`}
            role="option"
            aria-selected={index === active}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => {
              if (active !== index) setActive(index);
            }}
            onClick={() => pick(option)}
            className={[
              'flex min-h-(--mp-size-control) cursor-pointer flex-col justify-center px-4 py-2 text-start text-sm text-fg',
              index === active ? 'bg-muted' : '',
            ].join(' ')}
          >
            <span className="block">{option.label}</span>
            {option.description === undefined ? null : (
              <span className="block text-xs text-fg-muted">{option.description}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
