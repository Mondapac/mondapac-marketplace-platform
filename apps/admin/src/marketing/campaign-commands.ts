'use client';

import { useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import type { ContentRef } from './campaign-content.ts';
import { campaignPath } from './types.ts';

/** How the panel words a refused command: one message id per answer of the API, read by its code. */
export type CampaignProblem =
  | 'network'
  | 'denied'
  | 'changed'
  | 'taken'
  | 'promotions-off'
  | 'promotions-unavailable'
  | 'end-passed'
  | 'not-usable'
  | 'content-unavailable'
  | 'content-not-usable'
  | 'zones-gone'
  | 'generic';

const BY_CODE: Readonly<Record<string, CampaignProblem>> = {
  network: 'network',
  'marketing.changed': 'changed',
  'marketing.invalid-state': 'changed',
  'marketing.not-found': 'changed',
  'marketing.promotion-taken': 'taken',
  'marketing.promotions-off': 'promotions-off',
  'marketing.promotions-unavailable': 'promotions-unavailable',
  'marketing.content-unavailable': 'content-unavailable',
};

export function campaignProblemOf(failure: ApiFailure): CampaignProblem {
  const fields = failure.details?.fields ?? [];
  if (fields.some(({ path, code }) => path === 'endsAt' && code === 'in-past')) {
    return 'end-passed';
  }
  if (fields.some(({ path }) => path?.startsWith('promotionIds') === true)) return 'not-usable';
  if (fields.some(({ path }) => path?.startsWith('content') === true)) return 'content-not-usable';
  if (fields.some(({ path }) => path?.startsWith('zones') === true)) return 'zones-gone';
  return BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
}

/** The entries of the sent `content` that were refused, by their place in it. */
export const refusedContentOf = (failure: ApiFailure): readonly number[] =>
  (failure.details?.fields ?? []).flatMap(({ path }) => {
    const place = /^content\.(\d+)$/u.exec(path ?? '')?.[1];
    return place === undefined ? [] : [Number(place)];
  });

export type CampaignCommand =
  | { readonly kind: 'schedule' | 'unschedule' | 'end' | 'delete' }
  | { readonly kind: 'promotions'; readonly promotionIds: readonly string[] }
  | { readonly kind: 'content'; readonly content: readonly ContentRef[] };

/**
 * The commands of one campaign, each with the version the admin saw. Scheduling a large budget (or
 * none) asks for a fresh two-step code first. Null is done; `cancelled` is a closed code dialog.
 */
export function useCampaignCommand(csrfToken: string) {
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [refusedContent, setRefusedContent] = useState<readonly number[]>([]);
  const busy = useRef(false);

  async function run(
    { id, version }: { readonly id: string; readonly version: number },
    command: CampaignCommand,
  ): Promise<CampaignProblem | 'cancelled' | 'busy' | null> {
    if (busy.current) return 'busy';
    busy.current = true;
    setPending(true);
    const path = campaignPath(id);
    const expectedVersion = version;
    const result =
      command.kind === 'delete'
        ? await guarded(
            'DELETE',
            `${path}?expectedVersion=${expectedVersion}`,
            undefined,
            csrfToken,
          )
        : command.kind === 'promotions'
          ? await guarded(
              'PUT',
              `${path}/promotions`,
              { expectedVersion, promotionIds: command.promotionIds },
              csrfToken,
            )
          : command.kind === 'content'
            ? await guarded(
                'PUT',
                `${path}/content`,
                { expectedVersion, content: command.content },
                csrfToken,
              )
            : await guarded('POST', `${path}/${command.kind}`, { expectedVersion }, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return null;
    if (isStepUpCancelled(result)) return 'cancelled';
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'cancelled';
    }
    setRefusedContent(refusedContentOf(result.failure));
    return campaignProblemOf(result.failure);
  }

  return { run, pending, refusedContent };
}
