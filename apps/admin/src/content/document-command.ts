'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';

export interface DocumentProblem {
  /** The API's code (`validation.failed`, `storefront.conflict`, ...) or `network`. */
  readonly code: string;
  readonly status: number;
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

export type DocumentResult<View> =
  | { readonly ok: true; readonly view: View }
  | { readonly ok: false; readonly problem: DocumentProblem };

/**
 * Runs one change of a draft-and-publish document (the footer, a mega menu) at a time: a second
 * press before the answer is ignored. The refusal is kept for the caller to word. A change answers
 * the whole document as it is now. `null`: the press was ignored, the session ended or the admin
 * closed the two-step code dialog.
 */
export function useDocumentCommand<View>(csrfToken: string) {
  const router = useRouter();
  const callApi = useGuardedCall();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<DocumentProblem | null>(null);

  const run = useCallback(
    async (
      method: 'POST' | 'PUT',
      path: string,
      body: Record<string, unknown>,
    ): Promise<DocumentResult<View> | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);
      setProblem(null);
      try {
        const result = await callApi<View>(method, path, body, csrfToken);
        if (result.ok) return { ok: true, view: result.body };
        if (isStepUpCancelled(result)) return null;
        if (result.failure.status === 401) {
          router.replace('/session-ended');
          return null;
        }
        const refused: DocumentProblem = {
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
