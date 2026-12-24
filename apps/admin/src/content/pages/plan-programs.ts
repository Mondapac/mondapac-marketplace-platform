import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';

/** The programs of the plan builder a page may show (storefront `list-plan-programs`). */
export const PLAN_PROGRAMS_API_PATH = 'storefront/admin/plan-programs';

/** One program by name, with its plans and the benefits a comparison can show; never a price. */
export interface PlanProgram {
  readonly id: string;
  readonly name: string;
  readonly audience: string;
  /** `off`: it may be placed on a page now; buyers see it once it is switched on. */
  readonly status: string;
  readonly plans: readonly {
    readonly id: string;
    readonly name: string;
    readonly published: boolean;
  }[];
  readonly benefits: readonly string[];
}

export type PlanProgramsState =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly retry: () => void }
  | { readonly state: 'ready'; readonly programs: readonly PlanProgram[] };

/** The programs for a module form that asks for one; without `needed` nothing is read. */
export function usePlanPrograms(needed: boolean): PlanProgramsState {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<readonly PlanProgram[] | 'loading' | 'failed'>('loading');
  useEffect(() => {
    if (!needed) return;
    let current = true;
    void callApi<{ programs: readonly PlanProgram[] | null }>('GET', PLAN_PROGRAMS_API_PATH).then(
      (result) => {
        if (current) setRead(result.ok ? (result.body.programs ?? 'failed') : 'failed');
      },
    );
    return () => {
      current = false;
    };
  }, [needed, attempt]);
  const retry = useCallback(() => {
    setRead('loading');
    setAttempt((n) => n + 1);
  }, []);
  if (read === 'loading') return { state: 'loading' };
  if (read === 'failed') return { state: 'failed', retry };
  return { state: 'ready', programs: read };
}
