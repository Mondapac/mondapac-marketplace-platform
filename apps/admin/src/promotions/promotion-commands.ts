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
  | 'own-request'
  | 'new-approver'
  | 'new-requester'
  | 'raise'
  | 'generic';

const BY_CODE: Readonly<Record<string, PromotionProblem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.too-many-active': 'too-many-active',
  'promotions.not-editable': 'not-editable',
  'promotions.approver-is-requester': 'own-request',
  'promotions.approver-not-settled': 'new-approver',
  'promotions.requester-not-settled': 'new-requester',
  'promotions.raise-needs-approval': 'raise',
};

export function problemOf(failure: ApiFailure): PromotionProblem {
  if (failure.details?.fields?.some((field) => field.code === 'below-spent') === true) {
    return 'below-spent';
  }
  return BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
}

export type PromotionCommand =
  | { readonly kind: 'pause' | 'resume' }
  | { readonly kind: 'budget'; readonly budgetMinor: string }
  /** A second admin decides on the entry the page showed; a later change makes another entry. */
  | { readonly kind: 'approve' | 'decline'; readonly approvalId: string };

const pathOf = (
  id: string,
  command: Exclude<PromotionCommand, { readonly kind: 'budget' }>,
): string =>
  command.kind === 'approve' || command.kind === 'decline'
    ? `promotions/admin/promotion-approvals/${encodeURIComponent(command.approvalId)}/${command.kind}`
    : `${promotionPath(id)}/${command.kind}`;

/**
 * Pause, resume, the budget and the second admin's decision of one promotion. A large platform
 * budget and an approval ask for a fresh two-step code first. Null is done; `waiting` is a larger
 * budget that a second admin has to approve; `cancelled` is a closed code dialog (nothing changed, no
 * message).
 */
export function usePromotionCommand(csrfToken: string) {
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function run(
    id: string,
    command: PromotionCommand,
  ): Promise<PromotionProblem | 'cancelled' | 'busy' | 'waiting' | null> {
    if (busy.current) return 'busy';
    busy.current = true;
    setPending(true);
    const result =
      command.kind === 'budget'
        ? await guarded<{ readonly budgetMinor?: string | null }>(
            'PUT',
            `${promotionPath(id)}/budget`,
            { budgetMinor: command.budgetMinor },
            csrfToken,
          )
        : await guarded('POST', pathOf(id, command), {}, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) {
      if (command.kind !== 'budget') return null;
      // The answer still shows the budget it had.
      const { budgetMinor } = result.body as { readonly budgetMinor?: string | null };
      return budgetMinor === undefined || budgetMinor === command.budgetMinor ? null : 'waiting';
    }
    if (isStepUpCancelled(result)) return 'cancelled';
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'cancelled';
    }
    return problemOf(result.failure);
  }

  return { run, pending };
}
