'use client';

import { useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { membershipProblemOf } from './errors.ts';

export type WriteOutcome<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | {
      readonly kind: 'problem';
      readonly problem: string;
      /** What the message needs beyond its key: the refused fields, a limit. */
      readonly details: ApiFailure['details'];
    }
  | { readonly kind: 'cancelled' };

/**
 * One membership write at a time, through the guarded call (a fresh two-step code may be asked in
 * place). A 401 leaves for the session-ended page; anything else refused becomes a message key
 * under `memberships.error`. Nothing is optimistic: the caller adopts the server's answer.
 */
export function useMembershipWrite(csrfToken: string) {
  const guarded = useGuardedCall();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  async function write<T>(path: string, body: unknown): Promise<WriteOutcome<T>> {
    if (busy.current) return { kind: 'cancelled' };
    busy.current = true;
    setPending(true);
    const result = await guarded<T>('POST', path, body, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return { kind: 'ok', body: result.body };
    if (isStepUpCancelled(result)) return { kind: 'cancelled' };
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'cancelled' };
    }
    return {
      kind: 'problem',
      problem: membershipProblemOf(result.failure),
      details: result.failure.details,
    };
  }

  return { write, pending };
}
