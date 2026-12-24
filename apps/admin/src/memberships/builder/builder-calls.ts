'use client';

import { useRef, useState } from 'react';
import { callApi, type ApiResult } from '../../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../../step-up/step-up.tsx';
import { membershipProblemOf } from '../errors.ts';
import {
  planVersionsApiPath,
  type Audience,
  type BuilderPlan,
  type EstimateAnswer,
  type EstimateAssumptions,
  type PlanConflict,
  type PlanContent,
  type PlanVersions,
  type Program,
  type ProgramStatusAnswer,
  type PublishCheck,
  type PublishResult,
  type VersionChange,
} from './types.ts';

export type BuilderOutcome<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | {
      readonly kind: 'refused';
      /** A message key under `memberships.error`. */
      readonly problem: string;
      readonly fields: readonly { readonly path: string; readonly code: string }[];
      /** `plan-conflicts` only. */
      readonly conflicts: readonly PlanConflict[];
    }
  /** The press was ignored (one call at a time), the code dialog was closed, or the session ended. */
  | { readonly kind: 'none' };

/**
 * The plan builder's calls, one at a time. A draft reaches nobody, so its calls ask no two-step code;
 * publishing and the program's switch may ask one in place (the guarded call).
 */
export function useBuilderCalls(csrfToken: string) {
  const guarded = useGuardedCall();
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
    if (isStepUpCancelled(result)) return { kind: 'none' };
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'none' };
    }
    return {
      kind: 'refused',
      problem: membershipProblemOf(result.failure),
      fields: result.failure.details?.fields ?? [],
      conflicts: result.failure.details?.conflicts ?? [],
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
    publishCheck: (planId: string) =>
      run(() => callApi<PublishCheck>('GET', `memberships/admin/plans/${planId}/publish-check`)),
    publish: (
      planId: string,
      body: {
        readonly draftVersion: number;
        /** Wall-clock times in the program's zone; null: now, and no return. */
        readonly startsAt: string | null;
        readonly endsAt: string | null;
        readonly reason: string;
        readonly applyNowToMembers: boolean;
      },
    ) =>
      run(() =>
        guarded<PublishResult>(
          'POST',
          `memberships/admin/plans/${planId}/publish`,
          body,
          csrfToken,
        ),
      ),
    cancelSchedule: (planId: string, scheduleId: string) =>
      run(() =>
        callApi<null>(
          'POST',
          `memberships/admin/plans/${planId}/schedule/cancel`,
          { scheduleId },
          csrfToken,
        ),
      ),
    versions: (planId: string) =>
      run(() => callApi<PlanVersions>('GET', planVersionsApiPath(planId))),
    compare: (a: string, b: string) =>
      run(() =>
        callApi<{ readonly changes: readonly VersionChange[] }>(
          'GET',
          `memberships/admin/versions/compare?${new URLSearchParams({ a, b }).toString()}`,
        ),
      ),
    restore: (versionId: string, draftVersion: number) =>
      run(() =>
        callApi<BuilderPlan>(
          'POST',
          `memberships/admin/versions/${versionId}/restore`,
          { draftVersion },
          csrfToken,
        ),
      ),
    estimate: (planId: string, assumptions: EstimateAssumptions) =>
      run(() =>
        callApi<EstimateAnswer>(
          'POST',
          `memberships/admin/plans/${planId}/estimate`,
          { assumptions },
          csrfToken,
        ),
      ),
    setStatus: (
      programId: string,
      body: {
        readonly status: 'on' | 'off';
        readonly version: number;
        readonly reason: string;
      },
    ) =>
      run(() =>
        guarded<ProgramStatusAnswer>(
          'POST',
          `memberships/admin/programs/${programId}/status`,
          body,
          csrfToken,
        ),
      ),
  };
}
