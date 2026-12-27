import { useRef, useState } from 'react';
import type { ApiFailure, ApiResult } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../step-up/step-up.tsx';
import { taxProblemOf } from './errors.ts';

/**
 * One call of a dialog at a time, with the two-step code asked for when the API needs it. A refusal,
 * a wrong code or a closed code dialog leaves the form as it is; `problem` is what `problemOf` makes
 * of the failure, by default a key of `tax.error`.
 */
export function useTaxCall(
  csrfToken: string,
  problemOf: (failure: ApiFailure) => string = taxProblemOf,
) {
  const call = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  /** The answer, or null when the call was refused, given up or already running. */
  async function send<T>(
    method: 'POST' | 'PUT',
    path: string,
    body: object,
    proofFor?: ProofSubject,
  ): Promise<T | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setProblem(null);
    let result: ApiResult<T>;
    try {
      result = await call<T>(method, path, body, csrfToken, proofFor);
    } finally {
      busy.current = false;
      setPending(false);
    }
    if (result.ok) return result.body;
    if (isStepUpCancelled(result)) return null;
    if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(problemOf(result.failure));
    return null;
  }

  return { pending, problem, clear: () => setProblem(null), send };
}
