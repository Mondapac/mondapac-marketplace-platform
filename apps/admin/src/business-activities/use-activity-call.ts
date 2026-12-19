'use client';

import { useCallback, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { activityProblemOf, type ActivityProblem } from './activity-errors.ts';

export type Outcome<T> =
  | { readonly ok: true; readonly body: T }
  | { readonly ok: false; readonly problem: ActivityProblem | null };

/**
 * One write of the activity screen at a time. A rejected session sends the page to sign-in; any
 * other refusal is kept as a problem to show; a second call while one runs is ignored.
 */
export function useActivityCall(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<ActivityProblem | null>(null);
  const busy = useRef(false);
  // A write that a rule guards asks for the two-step code and repeats once it is proven.
  const guarded = useGuardedCall();

  const run = useCallback(
    async <T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<Outcome<T>> => {
      if (busy.current) return { ok: false, problem: null };
      busy.current = true;
      setPending(true);
      setProblem(null);
      const result = await guarded<T>(method, path, body, csrfToken);
      busy.current = false;
      setPending(false);
      if (result.ok) return { ok: true, body: result.body };
      // The admin closed the two-step code dialog: the screen stays as it was, with no message.
      if (isStepUpCancelled(result)) return { ok: false, problem: null };
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return { ok: false, problem: null };
      }
      const next = activityProblemOf(result.failure);
      setProblem(next);
      return { ok: false, problem: next };
    },
    [csrfToken, guarded],
  );

  return { run, pending, problem };
}
