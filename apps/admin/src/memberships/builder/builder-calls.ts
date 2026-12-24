'use client';

import { useRef, useState } from 'react';
import { callApi, type ApiResult } from '../../api/client.ts';
import { membershipProblemOf } from '../errors.ts';
import type { Audience, BuilderPlan, PlanContent, Program } from './types.ts';

export type BuilderOutcome<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | {
      readonly kind: 'refused';
      /** A message key under `memberships.error`. */
      readonly problem: string;
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The press was ignored (one call at a time) or the session ended. */
  | { readonly kind: 'none' };

/** The plan builder's calls, one at a time. None asks a two-step code: a draft reaches nobody. */
export function useBuilderCalls(csrfToken: string) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  async function run<T>(call: () => Promise<ApiResult<T>>): Promise<BuilderOutcome<T>> {
    if (busy.current) return { kind: 'none' };
    busy.current = true;
    setPending(true);
    const result = await call();
    busy.current = false;
    setPending(false);
    if (result.ok) return { kind: 'ok', body: result.body };
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'none' };
    }
    return {
      kind: 'refused',
      problem: membershipProblemOf(result.failure),
      fields: result.failure.details?.fields ?? [],
    };
  }

  return {
    pending,
    readProgram: (programId: string) =>
      run(() => callApi<Program>('GET', `memberships/admin/programs/${programId}`)),
    addProgram: (body: {
      readonly key: string;
      readonly name: string;
      readonly audience: Audience;
    }) => run(() => callApi<Program>('POST', 'memberships/admin/programs', body, csrfToken)),
    addPlan: (
      programId: string,
      body: { readonly key: string; readonly name: string; readonly copyOf: string | null },
    ) =>
      run(() =>
        callApi<BuilderPlan>(
          'POST',
          `memberships/admin/programs/${programId}/plans`,
          body,
          csrfToken,
        ),
      ),
    saveDraft: (
      planId: string,
      body: { readonly version: number; readonly content: PlanContent },
    ) =>
      run(() =>
        callApi<BuilderPlan>('PUT', `memberships/admin/plans/${planId}/draft`, body, csrfToken),
      ),
  };
}
