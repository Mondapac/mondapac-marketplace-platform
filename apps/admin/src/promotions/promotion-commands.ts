'use client';

import { useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { promotionPath } from './types.ts';

/** How the panel words a refused command: one message id per answer of the API, read by its code. */
export type PromotionProblem =
  | 'network'
  | 'denied'
  | 'disabled'
  | 'changed'
  | 'too-many-active'
  | 'not-editable'
  | 'below-spent'
  | 'generic';

const BY_CODE: Readonly<Record<string, PromotionProblem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.too-many-active': 'too-many-active',
  'promotions.not-editable': 'not-editable',
};

export function problemOf(failure: ApiFailure): PromotionProblem {
  if (failure.details?.fields?.some((field) => field.code === 'below-spent') === true) {
    return 'below-spent';
  }
  return BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
}

export type PromotionCommand =
  { readonly kind: 'pause' | 'resume' } | { readonly kind: 'budget'; readonly budgetMinor: string };

/**
 * Pause, resume and the budget of one promotion. A large platform budget asks for a fresh two-step
 * code first. Null is done; `cancelled` is a closed code dialog (nothing changed, no message).
 */
export function usePromotionCommand(csrfToken: string) {
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function run(
    id: string,
    command: PromotionCommand,
  ): Promise<PromotionProblem | 'cancelled' | 'busy' | null> {
    if (busy.current) return 'busy';
    busy.current = true;
    setPending(true);
    const result =
      command.kind === 'budget'
        ? await guarded(
            'PUT',
            `${promotionPath(id)}/budget`,
            { budgetMinor: command.budgetMinor },
            csrfToken,
          )
        : await guarded('POST', `${promotionPath(id)}/${command.kind}`, {}, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return null;
    if (isStepUpCancelled(result)) return 'cancelled';
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'cancelled';
    }
    return problemOf(result.failure);
  }

  return { run, pending };
}
