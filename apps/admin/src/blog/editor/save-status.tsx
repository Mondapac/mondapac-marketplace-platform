'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { savedAgo, type SaveState } from './autosave-model.ts';

/**
 * Where the autosave stands, in the editor's top bar (sample 6b). The visible text changes at most
 * once a minute; screen readers hear a short status only when the state itself changes ("Saved",
 * not every second), and a failure is a button that tries again or shows the field to fix.
 */
export function SaveStatus({
  state,
  dirty = false,
  onRetry,
  onFix,
}: {
  readonly state: SaveState;
  /** Text was typed since the last save: "Unsaved changes" until the next save starts. */
  readonly dirty?: boolean;
  readonly onRetry: () => void;
  readonly onFix: () => void;
}) {
  const t = useTranslations('blog.editor.autosave');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.kind !== 'saved') return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [state]);

  let shown: ReactNode = null;
  let spoken = '';
  switch (state.kind) {
    case 'idle':
      if (dirty) shown = t('unsaved');
      break;
    case 'saving':
      shown = t('saving');
      spoken = t('saving');
      break;
    case 'saved': {
      if (dirty) {
        shown = t('unsaved');
        break;
      }
      const ago = savedAgo(state.at, now);
      shown = ago.key === 'saved.now' ? t('saved.now') : t('saved.minutes', { n: ago.n });
      spoken = t('saved.sr');
      break;
    }
    case 'failed':
      spoken = t('failed');
      shown = (
        <>
          <span className="text-critical-fg">{t('failed')}</span>
          {' · '}
          <button
            type="button"
            className="font-medium text-link underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
            onClick={onRetry}
          >
            {t('retry')}
          </button>
        </>
      );
      break;
    case 'offline':
      shown = t('offline');
      spoken = t('offline');
      break;
    case 'conflict':
      shown = <span className="text-critical-fg">{t('conflict')}</span>;
      spoken = t('conflict');
      break;
    case 'invalid':
      // Changed since the refusal: the next save tells whether the fields are right now.
      if (dirty) {
        shown = t('unsaved');
        break;
      }
      spoken = t('invalid', { count: state.count });
      shown = (
        <button
          type="button"
          className="font-medium text-critical-fg underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
          onClick={onFix}
        >
          {t('invalid', { count: state.count })}
        </button>
      );
      break;
  }
  return (
    <span className="text-sm text-fg-muted" data-save-state={state.kind}>
      <span aria-hidden={state.kind === 'failed' || state.kind === 'invalid' ? undefined : true}>
        {shown}
      </span>
      <span role="status" className="sr-only">
        {spoken}
      </span>
    </span>
  );
}
