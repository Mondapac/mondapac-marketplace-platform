'use client';

import { Button, FileButton, Icon, saveFile, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { readAsBase64 } from '../categories/import/import-model.ts';
import { LETTER_ACCEPT, LETTERS_PATH, MAX_LETTER_BYTES } from './answers-types.ts';

/** A letter the API holds, with the words the page has for it; a file's name is stored nowhere. */
export interface PickedLetter {
  readonly id: string;
  readonly label: string;
}

const FILE_PROBLEMS: Readonly<Record<string, string>> = {
  'file.unsupported-type': 'type',
  'file.too-large': 'size',
  'file.too-many-pixels': 'pixels',
  'file.unreadable': 'unreadable',
  'file.password-protected': 'password',
  'file.infected': 'infected',
  'file.busy': 'busy',
  'file.scan-unavailable': 'scan',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
};

/** The message key (under `tax-answers.letter-error`) for a refused letter. */
export function letterProblemOf({ code, status }: ApiFailure): string {
  const named = FILE_PROBLEMS[code];
  if (named !== undefined) return named;
  if (status === 413) return 'size';
  return status === 403 ? 'denied' : 'unavailable';
}

/**
 * The adviser's letter: a new file, sent, scanned and stored as it is chosen, or one an earlier answer
 * has already. A file no answer uses is deleted by the API on its own.
 */
export function LetterField({
  letter,
  stored,
  csrfToken,
  disabled,
  onLetter,
  onBusy,
}: {
  readonly letter: PickedLetter | null;
  readonly stored: readonly PickedLetter[];
  readonly csrfToken: string;
  readonly disabled: boolean;
  readonly onLetter: (letter: PickedLetter | null) => void;
  readonly onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations('tax-answers');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = useId();
  const shown = problem === null ? undefined : t(`letter-error.${problem}`);
  const choose = t(letter === null ? 'form.letter-choose' : 'form.letter-another');
  const sent = letter !== null && stored.every(({ id }) => id !== letter.id);

  async function add(list: FileList | null) {
    const file = list?.[0];
    if (file === undefined || busy) return;
    setProblem(null);
    if (file.size > MAX_LETTER_BYTES) return setProblem('size');
    setBusy(true);
    onBusy(true);
    const data = await readAsBase64(file);
    const answer =
      data === null || data === ''
        ? null
        : await callApi<{ readonly id: string }>('POST', LETTERS_PATH, { file: data }, csrfToken);
    setBusy(false);
    onBusy(false);
    // The same file can be chosen again after a refusal.
    if (input.current !== null) input.current.value = '';
    if (answer === null) setProblem('unreadable');
    else if (answer.ok) onLetter({ id: answer.body.id, label: file.name });
    else if (answer.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(letterProblemOf(answer.failure));
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-fg">{t('form.letter')}</span>
      {sent ? (
        <p className="m-0 flex items-center gap-2 text-sm text-fg">
          <Icon name="file" className="shrink-0 text-icon" />
          <bdi className="min-w-0 wrap-anywhere">{letter.label}</bdi>
          <Button
            variant="quiet"
            size="sm"
            disabled={disabled || busy}
            aria-label={`${t('form.letter-clear')}: ${letter.label}`}
            onClick={() => {
              onLetter(null);
              input.current?.focus();
            }}
          >
            {t('form.letter-clear')}
          </Button>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <FileButton
          inputRef={input}
          accept={LETTER_ACCEPT}
          disabled={disabled || busy}
          onFiles={(list) => void add(list)}
          aria-label={`${choose}, ${t('form.letter')}`}
          aria-describedby={shown === undefined ? `${ids}-help` : `${ids}-help ${ids}-error`}
          {...(shown === undefined ? {} : { 'aria-invalid': true })}
        >
          {choose}
        </FileButton>
        <span role="status" className="text-sm text-fg-muted">
          {busy ? t('form.letter-sending') : null}
        </span>
      </div>
      <p id={`${ids}-help`} className="m-0 text-sm text-fg-muted">
        {t('form.letter-help')}
      </p>
      {shown === undefined ? null : (
        <p id={`${ids}-error`} role="alert" className="m-0 text-sm text-critical-fg">
          {shown}
        </p>
      )}
      {stored.length === 0 ? null : (
        <Select
          label={t('form.letter-stored')}
          value={letter === null || sent ? '' : letter.id}
          disabled={disabled || busy}
          options={[
            { value: '', label: t('form.letter-stored-none') },
            ...stored.map(({ id, label }) => ({ value: id, label })),
          ]}
          onChange={({ target }) => {
            setProblem(null);
            onLetter(stored.find(({ id }) => id === target.value) ?? null);
          }}
        />
      )}
    </div>
  );
}

const TYPES: Readonly<Record<string, string>> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg' };

/** The letter of an answer: always saved to the computer, never opened in the panel. */
export function LetterDownload({
  letterId,
  answeredOn,
  name,
}: {
  readonly letterId: string;
  readonly answeredOn: string;
  /** What the letter is of, for a screen reader. */
  readonly name: string;
}) {
  const t = useTranslations('tax-answers.letter');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'denied' | 'missing' | 'unavailable' | null>(null);

  async function download() {
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/${LETTERS_PATH}/${encodeURIComponent(letterId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (response.status === 401) return window.location.assign('/session-ended');
      // An error page of a proxy is never saved as the letter.
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const extension = TYPES[type];
      if (!response.ok || extension === undefined) {
        const { status } = response;
        setFailure(status === 403 ? 'denied' : status === 404 ? 'missing' : 'unavailable');
        return;
      }
      saveFile(
        new Blob([await response.arrayBuffer()], { type: 'application/octet-stream' }),
        `tax-adviser-letter-${answeredOn}.${extension}`,
      );
    } catch {
      setFailure('unavailable');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        variant="secondary"
        loading={busy}
        aria-label={t('download-of', { name })}
        onClick={() => void download()}
      >
        {t('download')}
      </Button>
      <span role="status" className="text-sm text-fg-muted">
        {failure === null ? null : t(`failed.${failure}`)}
      </span>
    </span>
  );
}
