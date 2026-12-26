'use client';

import { useId } from 'react';
import { Icon } from '../icon/icon.tsx';
import { LANGUAGE_COOKIE, platformLanguage } from './index.ts';

/** Keeps the language chosen in this browser; null or English forgets it. */
export function rememberLanguage(language: string | null): void {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  const keep = platformLanguage(language)?.code;
  document.cookie =
    keep === undefined || keep === 'en'
      ? `${LANGUAGE_COOKIE}=; path=/; max-age=0; samesite=lax${secure}`
      : `${LANGUAGE_COOKIE}=${keep}; path=/; max-age=31536000; samesite=lax${secure}`;
}

export interface LanguageSelectProps {
  readonly label: string;
  /** Codes of the languages to choose from; one this release does not know is left out. */
  readonly languages: readonly string[];
  readonly value: string;
  readonly onChoose: (language: string) => void;
  /** While a choice is being saved: another one is ignored, and the control keeps the focus. */
  readonly busy?: boolean;
  /** Told to a screen reader once the page is in the new language, in that language. */
  readonly status?: string | undefined;
  /** Shown under the row after a choice that could not be saved. */
  readonly error?: string | undefined;
  /** Keeps the label for screen readers only (the pages before sign-in). */
  readonly hideLabel?: boolean;
}

/** The choice of the panel's language: each language by its own name, in its own letters. */
export function LanguageSelect({
  label,
  languages,
  value,
  onChoose,
  busy = false,
  status,
  error,
  hideLabel = false,
}: LanguageSelectProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={id}
          className="flex min-w-0 items-center gap-(--mp-space-2-5) text-sm text-fg"
        >
          <Icon name="globe" className="text-icon" />
          <span className={hideLabel ? 'sr-only' : undefined}>{label}</span>
        </label>
        <select
          id={id}
          value={value}
          aria-busy={busy}
          aria-describedby={error === undefined ? undefined : errorId}
          onChange={(event) => {
            if (!busy) onChoose(event.target.value);
          }}
          className="h-(--mp-size-control) min-w-0 max-w-full rounded-md border border-line-input bg-surface px-3 text-sm text-fg aria-busy:text-fg-muted"
        >
          {languages.map((code) => {
            const language = platformLanguage(code);
            return language === null ? null : (
              <option key={code} value={code} lang={language.htmlLang} dir={language.direction}>
                {language.nativeName}
              </option>
            );
          })}
        </select>
      </div>
      <span role="status" className="sr-only">
        {busy ? undefined : status}
      </span>
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="text-sm text-critical-fg">
          {error}
        </p>
      )}
    </div>
  );
}
