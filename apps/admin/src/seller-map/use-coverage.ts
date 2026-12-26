'use client';

import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { MapPlace } from './place.ts';
import { MAP_COVERAGE_PATH, type MapCoverage } from './types.ts';

interface Answer {
  readonly key: string;
  /** Null: it could not be read. */
  readonly body: MapCoverage | null;
}

export interface CoverageState {
  /** Null while it is on its way, not asked for, or not readable. */
  readonly coverage: MapCoverage | null;
  readonly failed: boolean;
}

/**
 * How far the postcodes of a service area are from a seller of the activity, now. `place` null: not
 * asked for. An answer is shown only for the place and activity it was read for.
 */
export function useCoverage(
  csrfToken: string,
  place: MapPlace | null,
  activityId: string | null,
  /** Another number asks again. */
  attempt: number,
): CoverageState {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const key = place === null ? '' : JSON.stringify([place, activityId, attempt]);
  useEffect(() => {
    if (key === '') return undefined;
    let current = true;
    const [{ region, area }, activity] = JSON.parse(key) as [MapPlace, string | null];
    void callApi<MapCoverage>(
      'POST',
      MAP_COVERAGE_PATH,
      {
        ...(region === null ? {} : { region }),
        area,
        ...(activity === null ? {} : { activityId: activity }),
      },
      csrfToken,
    ).then((result) => {
      if (current) setAnswer({ key, body: result.ok ? result.body : null });
    });
    return () => {
      current = false;
    };
  }, [key, csrfToken]);
  const now = key !== '' && answer?.key === key ? answer : null;
  return { coverage: now?.body ?? null, failed: now !== null && now.body === null };
}
