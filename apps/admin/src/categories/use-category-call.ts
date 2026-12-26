'use client';

import { useLocale } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../step-up/step-up.tsx';
import {
  categoryProblemOf,
  moveProductsProblemOf,
  restructureProblemOf,
  type CategoryProblem,
} from './category-errors.ts';

export type Outcome<T> =
  | { readonly ok: true; readonly body: T }
  | { readonly ok: false; readonly problem: CategoryProblem | null };

/**
 * One write of the category editor at a time. A rejected session sends the page to sign-in; any
 * other refusal is kept as a problem to show; a second call while one runs is ignored.
 */
export function useCategoryCall(csrfToken: string, mode: boolean | 'move-products' = false) {
  const pageLocale = useLocale();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<CategoryProblem | null>(null);
  const busy = useRef(false);
  const guarded = useGuardedCall();

  const run = useCallback(
    async <T>(
      method: 'POST' | 'PUT' | 'PATCH',
      path: string,
      body: unknown,
      options: {
        readonly namesCategoryVersion?: boolean;
        /** The write needs a two-step code for this one record: the code is asked and it repeats. */
        readonly proofFor?: ProofSubject;
      } = {},
    ): Promise<Outcome<T>> => {
      if (busy.current) return { ok: false, problem: null };
      busy.current = true;
      setPending(true);
      setProblem(null);
      const { proofFor } = options;
      const result =
        proofFor === undefined
          ? await callApi<T>(method, path, body, csrfToken)
          : await guarded<T>(method, path, body, csrfToken, proofFor);
      busy.current = false;
      setPending(false);
      if (result.ok) return { ok: true, body: result.body };
      // The code dialog was closed: nothing was saved and there is nothing to explain.
      if (isStepUpCancelled(result)) return { ok: false, problem: null };
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return { ok: false, problem: null };
      }
      const next =
        mode === 'move-products'
          ? moveProductsProblemOf(result.failure)
          : mode
            ? restructureProblemOf(result.failure, pageLocale)
            : categoryProblemOf(
                result.failure,
                method,
                options.namesCategoryVersion ?? method !== 'POST',
              );
      setProblem(next);
      return { ok: false, problem: next };
    },
    [pageLocale, csrfToken, guarded, mode],
  );

  return { run, pending, problem, clear: () => setProblem(null) };
}
