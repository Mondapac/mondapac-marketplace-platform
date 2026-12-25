'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useRow, type RowStore } from './row-store.ts';
import type { TranslationRow } from './types.ts';
import { saveRow } from './writes.ts';

const CELL = 'data-translation-cell';

/** Opens the next editable cell in reading order (down), or the next empty one (Tab). */
function openNext(from: HTMLElement, mode: 'down' | 'empty'): void {
  const cells = [...document.querySelectorAll<HTMLElement>(`[${CELL}]`)];
  const here = cells.findIndex((cell) => cell === from || cell.contains(from));
  const after = cells.slice(here + 1);
  const next = mode === 'down' ? after[0] : after.find((cell) => cell.dataset['empty'] === 'true');
  next?.click();
}

/**
 * The translation of a row, edited in place (design 6.3): a click opens the field in the language's
 * direction; Enter saves and moves down, Tab saves and moves to the next empty text, Esc cancels,
 * Shift+Enter is a new line. The checks of the API (placeholders, plural forms, tags, claim words)
 * answer under the field. A row of several keys is written key by key with one text.
 */
export function TranslationCell({
  row,
  language,
  direction,
  store,
  csrfToken,
  canEdit,
}: {
  readonly row: TranslationRow;
  readonly language: string;
  readonly direction: 'ltr' | 'rtl';
  readonly store: RowStore;
  readonly csrfToken: string;
  readonly canEdit: boolean;
}) {
  const t = useTranslations('translations.cell');
  const errors = useTranslations('translations.error');
  const problemsT = useTranslations('translations.problem');
  const current = useRow(store, row);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const holder = useRef<HTMLDivElement | null>(null);
  const cancelled = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!editing) return;
    const element = field.current;
    if (element === null) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);

  const open = () => {
    if (!canEdit || editing) return;
    cancelled.current = false;
    setDraft(current.text ?? '');
    setMessage(null);
    setEditing(true);
  };

  async function commit(move: 'down' | 'empty' | 'stay') {
    if (inFlight.current) return;
    const text = draft.trim();
    // Enter on a text whose English changed says that its words still fit: that is a save.
    const confirms = move === 'down' && current.status === 'changed';
    // Nothing typed, or nothing changed: close without a write.
    if (text === '' || (text === (current.text ?? '') && !confirms)) {
      setEditing(false);
      if (move !== 'stay' && holder.current !== null) openNext(holder.current, move);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setMessage(null);
    try {
      const outcome = await saveRow(language, current, text, csrfToken);
      if (outcome.change !== null) store.set(row.id, outcome.change);
      if (!outcome.ok) {
        const named = outcome.problems
          .map((problem) =>
            problemsT.has(problem.code.replace('.', '-'))
              ? problemsT(problem.code.replace('.', '-'), { name: problem.detail ?? '' })
              : problem.code,
          )
          .join(' ');
        setMessage(named === '' ? errors(outcome.problem) : `${errors(outcome.problem)} ${named}`);
        return;
      }
      setEditing(false);
      if (move !== 'stay' && holder.current !== null) openNext(holder.current, move);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const empty = current.text === null || current.text === '';
  if (!editing) {
    const shown = empty ? (
      <span className="text-fg-muted">{canEdit ? t('click') : t('empty')}</span>
    ) : (
      <span dir={direction} lang={language} className="whitespace-pre-wrap wrap-anywhere">
        {current.text}
      </span>
    );
    return canEdit ? (
      <div ref={holder} className="min-w-0">
        <button
          type="button"
          {...{ [CELL]: '' }}
          data-empty={empty ? 'true' : 'false'}
          onClick={open}
          aria-label={t('edit', { text: row.english })}
          className="block w-full min-w-0 rounded-md px-2 py-1 text-start hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {shown}
        </button>
        {message === null ? null : (
          <p role="status" className="mt-1 px-2 text-sm text-critical-fg">
            {message}
          </p>
        )}
      </div>
    ) : (
      shown
    );
  }
  return (
    <div ref={holder} className="min-w-0" {...{ [CELL]: '' }} data-empty="false">
      <textarea
        ref={field}
        value={draft}
        dir={direction}
        lang={language}
        rows={Math.min(6, Math.max(1, draft.split('\n').length))}
        disabled={pending}
        aria-label={t('field', { text: row.english })}
        aria-invalid={message !== null}
        aria-describedby={message === null ? undefined : `${row.id}-problem`}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            cancelled.current = true;
            setEditing(false);
            setMessage(null);
          } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void commit('down');
          } else if (event.key === 'Tab' && !event.shiftKey) {
            event.preventDefault();
            void commit('empty');
          }
        }}
        onBlur={() => {
          if (!cancelled.current && !inFlight.current) void commit('stay');
        }}
        className="w-full resize-y rounded-md border border-border bg-surface px-2 py-1 text-fg focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <p className="px-1 pt-1 text-sm text-fg-muted">{t('hint')}</p>
      {message === null ? null : (
        <p id={`${row.id}-problem`} role="alert" className="px-1 text-sm text-critical-fg">
          {message}
        </p>
      )}
    </div>
  );
}
