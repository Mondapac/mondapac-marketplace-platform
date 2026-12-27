'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import type { SelectOption } from '../form/select.tsx';
import { Switch } from '../form/switch.tsx';
import {
  SWITCH_CHANGED_RING,
  SWITCH_HIT_AREA,
  SwitchStateText,
  type SwitchStateTextProps,
} from '../form/switch-row.tsx';
import { inputRowDirection } from '../form/input-direction.ts';

interface SettingField {
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
  readonly changed: boolean;
  readonly disabled: boolean;
}

/** How long a row reached from the palette stays highlighted. */
export const FOUND_MS = 4000;

const FieldContext = createContext<SettingField | null>(null);

/** The wiring the row gives its control: id, aria-describedby, invalid and changed state. */
export function useSettingField(): SettingField {
  const field = useContext(FieldContext);
  if (field === null) throw new Error('A setting control must be inside a SettingRow.');
  return field;
}

export interface SettingRowProps {
  readonly label: string;
  /** The language of a label that is data (a text the Market wrote) and can differ from the page's. */
  readonly labelLang?: string | undefined;
  /** Marks the label "(optional)"; the word comes from the caller. */
  readonly optionalLabel?: string;
  /** Help text under the label, on the start side. */
  readonly help?: ReactNode;
  /** Error text under the control; setting it marks the control invalid. */
  readonly error?: string | undefined;
  /** The value differs from the saved one: the control gets the attention ring. */
  readonly changed?: boolean;
  /** The row is view-only: its controls are disabled. */
  readonly disabled?: boolean;
  /** A group of controls (radios): the label names the group instead of one control. */
  readonly group?: boolean;
  /** A value shown as text, with no control: the label is plain text, not a `<label>`. */
  readonly plain?: boolean;
  /** Anchor for an error summary link; generated when absent. */
  readonly id?: string;
  /**
   * The setting's id in the command palette's registry. The row answers to `#setting-<settingId>`:
   * it scrolls into view, takes focus and is highlighted for a moment.
   */
  readonly settingId?: string;
  /** One control (`SettingInput`, `SettingSelect`, `SettingSwitch`) or a group of them. */
  readonly children: ReactNode;
}

/**
 * One setting: label and help on the start side, the control in a fixed 360 px column on the end
 * side once its section is 39rem (624 px) wide, stacked below that (the section is the container,
 * so the sidebar and the sub-navigation do not squeeze the label). The label is a real label for the control (or names a group); help and error
 * text are tied to the control with aria-describedby.
 */
export function SettingRow({
  label,
  labelLang,
  optionalLabel,
  help,
  error,
  changed = false,
  disabled = false,
  group = false,
  plain = false,
  id: given,
  settingId,
  children,
}: SettingRowProps) {
  const generated = useId();
  const id = given ?? generated;
  const row = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (settingId === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reveal = () => {
      const element = row.current;
      if (element === null || window.location.hash !== `#setting-${settingId}`) return;
      element.scrollIntoView?.({ block: 'center' });
      const control = element.querySelector<HTMLElement>('input, select, textarea, button');
      const target = control !== null && !control.hasAttribute('disabled') ? control : element;
      target.focus({ preventScroll: true });
      setFound(true);
      clearTimeout(timer);
      timer = setTimeout(() => setFound(false), FOUND_MS);
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => {
      window.removeEventListener('hashchange', reveal);
      clearTimeout(timer);
    };
  }, [settingId]);
  const labelId = `${id}-label`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ');
  const text = (
    <>
      {labelLang === undefined ? (
        label
      ) : (
        <bdi lang={labelLang} className="wrap-anywhere">
          {label}
        </bdi>
      )}
      {optionalLabel ? (
        <>
          {' '}
          <span className="font-normal text-fg-muted">({optionalLabel})</span>
        </>
      ) : null}
    </>
  );
  return (
    <div
      ref={row}
      data-setting={settingId}
      tabIndex={settingId === undefined ? undefined : -1}
      data-found={found ? '' : undefined}
      role={group ? 'group' : undefined}
      aria-labelledby={group ? labelId : undefined}
      aria-describedby={group ? describedBy || undefined : undefined}
      className="grid gap-1.5 border-b border-line-row px-5 py-4 transition-colors last:border-b-0 motion-reduce:transition-none data-found:bg-attention-bg data-found:ring-2 data-found:ring-inset data-found:ring-attention-border focus:outline-none @[39rem]:grid-cols-[minmax(0,1fr)_22.5rem] @[39rem]:gap-6"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        {group || plain ? (
          <span id={labelId} className="text-sm font-medium text-fg">
            {text}
          </span>
        ) : (
          <label id={labelId} htmlFor={id} className="text-sm font-medium text-fg">
            {text}
          </label>
        )}
        {help ? (
          <p id={helpId} className="text-sm text-fg-muted">
            {help}
          </p>
        ) : null}
      </div>
      <div className="min-w-0">
        <FieldContext.Provider
          value={{
            id,
            describedBy: group ? undefined : describedBy || undefined,
            invalid: Boolean(error),
            changed,
            disabled,
          }}
        >
          {children}
        </FieldContext.Provider>
        {error ? (
          <p id={errorId} className="mt-1.5 text-sm text-critical-fg">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The edge of a control: critical when invalid, the attention ring when changed. */
function edge(field: SettingField): string {
  if (field.invalid) return 'border-critical-solid';
  return field.changed
    ? 'border-attention-solid ring-2 ring-attention-border'
    : 'border-line-input';
}

export interface SettingInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'aria-describedby' | 'aria-invalid' | 'disabled'
> {
  /** Fixed text before the value, shown inside the control (US$). Left-to-right. */
  readonly prefix?: string;
  /** A password input gets a show/hide toggle when both are given; these are its labels. */
  readonly showLabel?: string;
  readonly hideLabel?: string;
}

/** A text input for a `SettingRow`: the row names it, so it has no label of its own. */
export function SettingInput({
  prefix,
  showLabel,
  hideLabel,
  className,
  ...rest
}: SettingInputProps) {
  const field = useSettingField();
  const [revealed, setRevealed] = useState(false);
  // An emptied field hides again, so the next value typed is not on show.
  useEffect(() => {
    if (rest.value === '') setRevealed(false);
  }, [rest.value]);
  const revealable = rest.type === 'password' && showLabel !== undefined && hideLabel !== undefined;
  return (
    <div {...inputRowDirection(rest.type, prefix)} className="relative flex items-center">
      {prefix ? (
        <span className="flex h-(--mp-size-control) items-center rounded-s-md border border-e-0 border-line-input bg-subtle px-3 text-fg-muted">
          {prefix}
        </span>
      ) : null}
      <input
        id={field.id}
        aria-invalid={field.invalid ? true : undefined}
        aria-describedby={field.describedBy}
        disabled={field.disabled}
        className={[
          'h-(--mp-size-control) w-full border bg-surface px-3 text-fg disabled:bg-subtle disabled:text-fg-muted',
          prefix ? 'rounded-e-md' : 'rounded-md',
          // Room for the longest label, so a long value never runs under it.
          revealable ? 'pe-20' : '',
          edge(field),
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
        type={revealable && revealed ? 'text' : rest.type}
      />
      {revealable ? (
        <button
          type="button"
          onClick={() => setRevealed((value) => !value)}
          aria-controls={field.id}
          className="absolute inset-y-0 end-0 px-3 text-sm font-medium text-link"
        >
          {revealed ? hideLabel : showLabel}
        </button>
      ) : null}
    </div>
  );
}

export interface SettingTextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'id' | 'aria-describedby' | 'aria-invalid' | 'disabled'
> {
  /** A line under the control that counts characters ("120 of 2000"); part of its description. */
  readonly counter?: ReactNode;
}

/** A multi-line text control for a `SettingRow`, with an optional character counter. */
export function SettingTextArea({ counter, rows = 6, className, ...rest }: SettingTextAreaProps) {
  const field = useSettingField();
  const counterId = `${field.id}-counter`;
  const describedBy = [field.describedBy, counter ? counterId : null].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        id={field.id}
        rows={rows}
        aria-invalid={field.invalid ? true : undefined}
        aria-describedby={describedBy || undefined}
        disabled={field.disabled}
        className={[
          'w-full rounded-md border bg-surface px-3 py-2 text-fg disabled:bg-subtle disabled:text-fg-muted',
          edge(field),
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      />
      {counter ? (
        <div id={counterId} className="text-sm text-fg-muted">
          {counter}
        </div>
      ) : null}
    </div>
  );
}

export interface SettingSelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'aria-describedby' | 'aria-invalid' | 'children' | 'disabled'
> {
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
}

/** A native select for a `SettingRow`. */
export function SettingSelect({ options, placeholder, className, ...rest }: SettingSelectProps) {
  const field = useSettingField();
  return (
    <select
      id={field.id}
      aria-invalid={field.invalid ? true : undefined}
      aria-describedby={field.describedBy}
      disabled={field.disabled}
      className={[
        'h-(--mp-size-control) w-full rounded-md border bg-surface px-3 text-fg disabled:bg-subtle disabled:text-fg-muted',
        edge(field),
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {placeholder === undefined ? null : <option value="">{placeholder}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export interface SettingCheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'type' | 'aria-describedby' | 'aria-invalid' | 'disabled'
> {
  /** The state in words next to the box ("On" / "Off"); the row's label names the setting. */
  readonly text?: string;
}

/** A checkbox for a `SettingRow`, with the state in words beside it. */
export function SettingCheckbox({ text, className, ...rest }: SettingCheckboxProps) {
  const field = useSettingField();
  return (
    <span className="inline-flex items-center gap-2">
      <input
        id={field.id}
        type="checkbox"
        aria-describedby={field.describedBy}
        disabled={field.disabled}
        className={[
          'size-5 rounded-sm accent-accent disabled:cursor-not-allowed disabled:outline-1 disabled:outline-line-control',
          field.changed ? 'outline-2 outline-offset-2 outline-attention-solid' : '',
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      />
      {text ? (
        <span aria-hidden="true" className="text-sm text-fg-secondary">
          {text}
        </span>
      ) : null}
    </span>
  );
}

export interface SettingSwitchProps extends SwitchStateTextProps {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  /**
   * For a form read with `FormData`: a hidden input with this name is rendered while the switch
   * is on, as a checked checkbox would be.
   */
  readonly name?: string;
  readonly value?: string;
}

/**
 * The on/off control of a `SettingRow`, with the state in words beside it. It changes the draft
 * only, like every other setting control: the SaveBar counts it, marks it changed (ring) and
 * Discard undoes it. A row's `changed` and `disabled` come from the `SettingRow`.
 */
export function SettingSwitch({
  checked,
  onCheckedChange,
  onText,
  offText,
  name,
  value = 'on',
}: SettingSwitchProps) {
  const field = useSettingField();
  return (
    <span className="inline-flex items-center gap-2 max-lg:min-h-11">
      <Switch
        id={field.id}
        checked={checked}
        disabled={field.disabled}
        onCheckedChange={onCheckedChange}
        aria-describedby={field.describedBy}
        className={`${SWITCH_HIT_AREA} ${field.changed ? SWITCH_CHANGED_RING : ''}`}
      />
      <SwitchStateText checked={checked} onText={onText} offText={offText} />
      {name !== undefined && checked ? <input type="hidden" name={name} value={value} /> : null}
    </span>
  );
}
