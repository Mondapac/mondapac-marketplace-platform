'use client';

import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { countOf, type FormField, type PopupFormState } from './popup-form.ts';
import { headingId, type EditorSection } from './popup-sections.ts';

/** What every form section of the popup editor is given. */
export interface PopupSectionProps {
  readonly form: PopupFormState;
  /** The form as it was last saved, to mark a changed switch. */
  readonly baseline: PopupFormState;
  /** The message of a field's problem, if it has one. */
  readonly errorOf: (field: FormField) => string | undefined;
  /** Changes values and clears the problems of the named fields. */
  /** `patch` as a function gets the newest form: an upload ends after other edits. */
  readonly change: (
    patch: Partial<PopupFormState> | ((now: PopupFormState) => Partial<PopupFormState>),
    ...fields: FormField[]
  ) => void;
}

/** One part of the editor as a card; its heading takes the focus when the section list moves here. */
export function EditorCard({
  section,
  title,
  intro,
  children,
}: {
  readonly section: EditorSection;
  readonly title: string;
  readonly intro?: string;
  readonly children: ReactNode;
}) {
  const id = headingId(section);
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 scroll-mt-18 flex-col gap-5 rounded-lg border border-line bg-surface p-4 sm:p-6 lg:scroll-mt-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id={id} tabIndex={-1} className="text-base font-semibold outline-none">
          {title}
        </h2>
        {intro === undefined ? null : <p className="m-0 text-sm text-fg-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/** A digit, a currency sign or a percent sign: an amount or a date typed by hand. */
const NUMBERS = /[\p{Nd}\p{Sc}%٪]/u;
export const hasNumbers = (value: string): boolean => NUMBERS.test(value);

/**
 * The line under a text field: its help, "24 / 60" (in the critical colour once the text is too
 * long) and, for words buyers read, a warning when a number was typed that nothing keeps in step
 * with the real offer. The warning never stops a save.
 */
export function CountedHelp({
  text,
  value,
  max,
  warnNumbers,
}: {
  readonly text: string;
  readonly value: string;
  readonly max: number;
  /**
   * What to do instead: link the offer that writes the number (`offer`), or, on a sign-up form, link
   * its discount (`sign-up`), leave the number to the linked one (`sign-up-offer`), or write the same
   * as is on the picture (`picture-offer`).
   */
  readonly warnNumbers?: 'offer' | 'sign-up' | 'sign-up-offer' | 'picture-offer' | undefined;
}) {
  const t = useTranslations('content.popups.editor');
  const count = countOf(value);
  return (
    <>
      <span className="flex items-start justify-between gap-x-3">
        <span className="min-w-0">{text}</span>
        <span className={`shrink-0 ${count > max ? 'text-critical-fg' : ''}`}>
          {t('counter', { count, max })}
        </span>
      </span>
      {warnNumbers !== undefined && hasNumbers(value) ? (
        <span className="mt-1 block text-attention-fg">
          {t(warnNumbers === 'offer' ? 'numbers-warning' : `numbers-warning-${warnNumbers}`)}
        </span>
      ) : null}
    </>
  );
}

export interface RadioCardOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly help: string;
  /** Not available now; `help` then says why. */
  readonly disabled?: boolean;
}

/** One choice of a few, each a card with its explanation: real radio buttons in a fieldset. */
export function RadioCards<Value extends string>({
  legend,
  value,
  options,
  error,
  onChange,
}: {
  readonly legend: string;
  readonly value: Value;
  readonly options: readonly RadioCardOption<Value>[];
  readonly error?: string | undefined;
  readonly onChange: (value: Value) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <fieldset
      className="@container m-0 min-w-0 border-0 p-0"
      aria-describedby={error === undefined ? undefined : errorId}
    >
      <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{legend}</legend>
      <div className="grid gap-3 @md:grid-cols-2">
        {options.map((option, index) => {
          const off = option.disabled === true;
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              className={`flex min-w-0 items-start gap-3 rounded-md border border-line-input p-3 has-checked:border-accent has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-focus ${off ? 'cursor-not-allowed bg-muted/60' : 'cursor-pointer bg-surface'}`}
            >
              <input
                type="radio"
                name={id}
                value={option.value}
                checked={checked}
                // A stored choice that is not allowed any more stays reachable, so its error is too.
                disabled={off && !checked}
                aria-invalid={error !== undefined && checked ? true : undefined}
                aria-labelledby={`${id}-${index}`}
                aria-describedby={`${id}-${index}-help`}
                onChange={() => onChange(option.value)}
                className="mt-1 size-4 shrink-0 accent-accent focus-visible:outline-none"
              />
              <span className="min-w-0">
                <span
                  id={`${id}-${index}`}
                  className={`block text-sm font-medium ${off ? 'text-fg-muted' : 'text-fg'}`}
                >
                  {option.label}
                </span>
                <span id={`${id}-${index}-help`} className="block text-sm text-fg-muted">
                  {option.help}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {error === undefined ? null : (
        <p id={errorId} className="m-0 mt-1.5 text-sm text-critical-fg">
          {error}
        </p>
      )}
    </fieldset>
  );
}
