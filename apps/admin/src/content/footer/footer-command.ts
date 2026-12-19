'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../../step-up/step-up.tsx';
import type { FooterAdminView } from './footer-form.ts';

export interface FooterProblem {
  /** The API's code (`validation.failed`, `storefront.conflict`, ...) or `network`. */
  readonly code: string;
  readonly status: number;
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

export type FooterResult =
  | { readonly ok: true; readonly view: FooterAdminView }
  | { readonly ok: false; readonly problem: FooterProblem };

/** The codes that mean the footer changed under the editor: the page is read again. */
export const STALE_CODES: ReadonlySet<string> = new Set(['storefront.conflict']);

/**
 * Runs one change of the footer at a time (a second press before the answer is ignored) and keeps
 * the refusal for the caller to word. A change answers the whole footer as it is now. `null`: the
 * press was ignored or the session ended or the admin closed the two-step code dialog.
 */
export function useFooterCommand(csrfToken: string) {
  const router = useRouter();
  const callApi = useGuardedCall();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<FooterProblem | null>(null);

  const run = useCallback(
    async (
      method: 'POST' | 'PUT',
      path: string,
      body: Record<string, unknown>,
    ): Promise<FooterResult | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);
      setProblem(null);
      try {
        const result = await callApi<FooterAdminView>(method, path, body, csrfToken);
        if (result.ok) return { ok: true, view: result.body };
        if (isStepUpCancelled(result)) return null;
        if (result.failure.status === 401) {
          router.replace('/session-ended');
          return null;
        }
        const refused: FooterProblem = {
          code: result.failure.code,
          status: result.failure.status,
          fields: result.failure.details?.fields ?? [],
        };
        setProblem(refused);
        return { ok: false, problem: refused };
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [callApi, csrfToken, router],
  );

  const reset = useCallback(() => setProblem(null), []);
  return { pending, problem, run, reset };
}
