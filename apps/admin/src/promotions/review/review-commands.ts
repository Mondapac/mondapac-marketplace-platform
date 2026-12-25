'use client';

import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { problemOf, type PromotionProblem } from '../promotion-commands.ts';
import { reviewPath, type RejectionReason, type ReviewTarget } from './types.ts';

export type ReviewDecision =
  | { readonly decision: 'APPROVE' }
  | {
      readonly decision: 'REJECT';
      readonly rejectionReason: RejectionReason;
      readonly rejectionNote?: string;
    };

/**
 * Approves or rejects one entry of the review queue, on the version of the promotion the admin
 * saw: when the seller changed it meanwhile, nothing is decided and the answer is `changed`. Null
 * is done; `signed-out` leaves the page.
 */
export function useReviewDecision(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function decide(
    target: ReviewTarget,
    decision: ReviewDecision,
  ): Promise<PromotionProblem | 'signed-out' | 'busy' | null> {
    if (busy.current) return 'busy';
    busy.current = true;
    setPending(true);
    const result = await callApi<unknown>(
      'PUT',
      reviewPath(target.id),
      { ...decision, promotionVersion: target.version },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) return null;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'signed-out';
    }
    return problemOf(result.failure);
  }

  return { decide, pending };
}
