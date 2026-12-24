'use client';

import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { discountPath } from './types.ts';

/** How the panel words a refused command: one message id per answer of the API, read by its code. */
export type DiscountProblem =
  'network' | 'denied' | 'disabled' | 'changed' | 'too-many-active' | 'not-editable' | 'generic';

const BY_CODE: Readonly<Record<string, DiscountProblem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.too-many-active': 'too-many-active',
  'promotions.not-editable': 'not-editable',
};

export const problemOf = (failure: ApiFailure): DiscountProblem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');

/** Pause or resume one discount: null is done, `busy` a press while another one is on its way. */
export function useDiscountCommand(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function run(
    id: string,
    command: 'pause' | 'resume',
  ): Promise<DiscountProblem | 'busy' | null> {
    if (busy.current) return 'busy';
    busy.current = true;
    setPending(true);
    const result = await callApi('POST', `${discountPath(id)}/${command}`, undefined, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return null;
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return problemOf(result.failure);
  }

  return { run, pending };
}
