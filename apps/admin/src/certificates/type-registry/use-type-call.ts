'use client';

import { useCallback, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../../step-up/step-up.tsx';
import { typeProblemOf, type TypeProblem } from './errors.ts';

export type TypeOutcome<T> =
  | { readonly ok: true; readonly body: T }
  | { readonly ok: false; readonly problem: TypeProblem | null };

/**
 * One write of the type screens at a time. A rejected session sends the page to sign-in; any other
 * refusal is kept as a problem to show; a second call while one runs is ignored. `proofFor` names the
 * record a two-step code is asked for; when that dialog is closed nothing was sent and no problem shows.
 */
export function useTypeCall(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<TypeProblem | null>(null);
  const busy = useRef(false);
  const guarded = useGuardedCall();

  const run = useCallback(
    async <T>(path: string, body: unknown, proofFor?: ProofSubject): Promise<TypeOutcome<T>> => {
      if (busy.current) return { ok: false, problem: null };
      busy.current = true;
      setPending(true);
      setProblem(null);
      const result = await guarded<T>('POST', path, body, csrfToken, proofFor);
      busy.current = false;
      setPending(false);
      if (result.ok) return { ok: true, body: result.body };
      if (isStepUpCancelled(result)) return { ok: false, problem: null };
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return { ok: false, problem: null };
      }
      const next = typeProblemOf(result.failure);
      setProblem(next);
      return { ok: false, problem: next };
    },
    [csrfToken, guarded],
  );

  return { run, pending, problem };
}
