'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { POINTS_PROGRAM_PATH, type ProgramDraft, type ProgramPreview } from './types.ts';

const WAIT_MS = 500;

export type PreviewState =
  /** The form has mistakes of its own: there is nothing to work out yet. */
  | { readonly kind: 'none' }
  /** With the answer before the last change, to keep on the screen meanwhile. */
  | { readonly kind: 'loading'; readonly last: ProgramPreview | null }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly preview: ProgramPreview };

/**
 * What the draft costs, what it takes away from buyers and what the API finds wrong with it, asked
 * again half a second after the last change.
 */
export function usePreview(draft: ProgramDraft | null, csrfToken: string) {
  const [state, setState] = useState<PreviewState>({ kind: 'none' });
  const [again, setAgain] = useState(0);
  const latest = useRef(0);
  const text = draft === null ? null : JSON.stringify(draft);

  useEffect(() => {
    const ticket = ++latest.current;
    if (text === null) {
      setState({ kind: 'none' });
      return;
    }
    setState((now) => ({
      kind: 'loading',
      last: now.kind === 'ready' ? now.preview : now.kind === 'loading' ? now.last : null,
    }));
    const timer = setTimeout(() => {
      void callApi<ProgramPreview>(
        'POST',
        `${POINTS_PROGRAM_PATH}/preview`,
        JSON.parse(text),
        csrfToken,
      ).then((result) => {
        if (ticket !== latest.current) return;
        if (result.ok) setState({ kind: 'ready', preview: result.body });
        else if (result.failure.status === 401) window.location.assign('/session-ended');
        else setState({ kind: 'failed' });
      });
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [text, csrfToken, again]);

  return { state, retry: useCallback(() => setAgain((count) => count + 1), []) };
}
