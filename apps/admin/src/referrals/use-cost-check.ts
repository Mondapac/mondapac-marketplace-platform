'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { PROGRAM_PATH, type CostCheck, type TermsDraft } from './types.ts';

const WAIT_MS = 500;

export type CostState =
  /** The form has mistakes of its own: there is nothing to work out yet. */
  | { readonly kind: 'none' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly check: CostCheck };

/** What the terms in the form would cost, asked again half a second after the last change. */
export function useCostCheck(draft: TermsDraft | null, csrfToken: string) {
  const [state, setState] = useState<CostState>({ kind: 'none' });
  const [again, setAgain] = useState(0);
  const latest = useRef(0);
  const text = draft === null ? null : JSON.stringify(draft);

  useEffect(() => {
    const ticket = ++latest.current;
    if (text === null) {
      setState({ kind: 'none' });
      return;
    }
    setState({ kind: 'loading' });
    const timer = setTimeout(() => {
      void callApi<CostCheck>('POST', `${PROGRAM_PATH}/preview`, JSON.parse(text), csrfToken).then(
        (result) => {
          if (ticket !== latest.current) return;
          if (result.ok) setState({ kind: 'ready', check: result.body });
          else if (result.failure.status === 401) window.location.assign('/session-ended');
          else setState({ kind: 'failed' });
        },
      );
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [text, csrfToken, again]);

  return { state, retry: useCallback(() => setAgain((count) => count + 1), []) };
}
