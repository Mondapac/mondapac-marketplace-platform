import { useRef, useState } from 'react';
import type { ApiResult } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../step-up/step-up.tsx';
import { limitProblemOf } from './errors.ts';

/**
 * One call of a dialog at a time, with the two-step code asked for when the API needs it. A refusal,
 * a wrong code or a closed code dialog leaves the form as it is; `problem` is a key of `limits.error`.
 */
export function useLimitCall(csrfToken: string) {
  const call = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  /** True when the change was made; false when it was refused, given up or is already running. */
  async function send(path: string, body: object, proofFor: ProofSubject): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setProblem(null);
    let result: ApiResult<unknown>;
    try {
      result = await call('POST', path, body, csrfToken, proofFor);
    } finally {
      busy.current = false;
      setPending(false);
    }
    if (result.ok) return true;
    if (isStepUpCancelled(result)) return false;
    if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(limitProblemOf(result.failure));
    return false;
  }

  /** Reads the list again behind the open dialog, and says here when that failed. */
  async function refresh(read: () => Promise<boolean>): Promise<void> {
    setPending(true);
    try {
      setProblem((await read()) ? null : 'reload-failed');
    } finally {
      setPending(false);
    }
  }

  return { pending, problem, clear: () => setProblem(null), refresh, send };
}
