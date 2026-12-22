'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import {
  keptLines,
  lineText,
  LIST_LINE_MAX,
  LIST_MAX_LINES,
  LIST_MESSAGE_LIMIT,
  listMessage,
  type ReadList,
} from './list-photo.ts';

interface Row {
  readonly key: number;
  readonly value: string;
  readonly unsure: boolean;
}

/**
 * "This is how I read your list" (stage 3): the lines the API read, each one a text box the buyer
 * can correct or remove, "not sure" beside the lines the reader doubted, and Add a line. Find these
 * sends the kept lines as one ordinary message; nothing is sent before the buyer presses it.
 */
export function ListPhotoCheck({
  list,
  onSend,
  onCancel,
  disabled,
}: {
  readonly list: ReadList;
  /** The message the kept lines make; the widget sends it like a typed one. */
  readonly onSend: (message: string) => void;
  readonly onCancel: () => void;
  /** An answer is on its way, or the chat is paused: Find these waits. */
  readonly disabled: boolean;
}) {
  const t = useTranslations('assistant');
  const heading = useId();
  const next = useRef(list.lines.length);
  const [rows, setRows] = useState<readonly Row[]>(() =>
    list.lines.map((line, key) => ({ key, value: lineText(line), unsure: line.unsure })),
  );
  const box = useRef<Map<number, HTMLInputElement>>(new Map());

  const kept = keptLines(rows.map((row) => row.value));
  const message = listMessage(t('photo-message-lead'), kept);
  const tooLong = message.length > LIST_MESSAGE_LIMIT;
  const unsure = rows.filter((row) => row.unsure).length;

  const change = (key: number, value: string) =>
    setRows((now) => now.map((row) => (row.key === key ? { ...row, value, unsure: false } : row)));
  const remove = (key: number) => {
    const at = rows.findIndex((row) => row.key === key);
    const after = rows[at + 1] ?? rows[at - 1];
    setRows((now) => now.filter((row) => row.key !== key));
    // Focus moves to the next line, so a keyboard user is not dropped to the top of the page.
    if (after !== undefined) window.setTimeout(() => box.current.get(after.key)?.focus(), 0);
  };
  const add = () => {
    const key = next.current++;
    setRows((now) => [...now, { key, value: '', unsure: false }]);
    window.setTimeout(() => box.current.get(key)?.focus(), 0);
  };

  return (
    <div className="ascard aslist" role="group" aria-labelledby={heading}>
      <div className="cap" id={heading}>
        <Icon name="camera" />
        {t('photo-check-title')}
      </div>
      <div className="bd">
        <div className="asnote">
          {rows.length === 0 ? t('photo-check-none') : t('photo-check-text')}
          {unsure > 0 ? ` ${t('photo-check-unsure', { count: unsure })}` : ''}
        </div>
        {list.truncated ? (
          <div className="asnote">{t('photo-check-truncated', { max: LIST_MAX_LINES })}</div>
        ) : null}
        {rows.length > 0 ? (
          <ol className="aslines">
            {rows.map((row, at) => (
              <li key={row.key} className={row.unsure ? 'unsure' : undefined}>
                <input
                  ref={(el) => {
                    if (el) box.current.set(row.key, el);
                    else box.current.delete(row.key);
                  }}
                  type="text"
                  dir="auto"
                  value={row.value}
                  maxLength={LIST_LINE_MAX + 25}
                  aria-label={t('photo-line-label', { n: at + 1 })}
                  aria-describedby={row.unsure ? `${heading}-u${row.key}` : undefined}
                  disabled={disabled}
                  onChange={(event) => change(row.key, event.target.value)}
                />
                {row.unsure ? (
                  <span className="asunsure" id={`${heading}-u${row.key}`}>
                    {t('photo-unsure')}
                  </span>
                ) : null}
                <button
                  className="asx"
                  type="button"
                  aria-label={t('photo-line-remove', { n: at + 1 })}
                  title={t('photo-line-remove', { n: at + 1 })}
                  disabled={disabled}
                  onClick={() => remove(row.key)}
                >
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ol>
        ) : null}
        {tooLong ? (
          <div className="asnote" role="status">
            {t('photo-check-too-long')}
          </div>
        ) : null}
        <div className="asact">
          <button
            className="btn small"
            type="button"
            disabled={disabled || kept.length === 0 || tooLong}
            onClick={() => onSend(message)}
          >
            {t('photo-send', { count: kept.length })}
          </button>
          {rows.length < LIST_MAX_LINES ? (
            <button className="btn small ghost" type="button" disabled={disabled} onClick={add}>
              <Icon name="plus" />
              {t('photo-line-add')}
            </button>
          ) : null}
          <button className="aslk" type="button" onClick={onCancel}>
            {t('photo-cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
