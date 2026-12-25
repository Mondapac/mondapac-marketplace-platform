'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { campaignReportPath, type CampaignReport } from './report-types.ts';
import type { CampaignDetail } from './types.ts';

export interface CampaignReportRead {
  /** Null: the campaign has not started, or the admin may not see its results. */
  readonly report: CampaignReport | 'loading' | 'failed' | null;
  readonly retry: () => void;
}

/**
 * The results of a campaign that has started, read after the page is shown because they take the
 * longest. They are read again when its state or promotions change; when that fails, what is on
 * the page stays, with its own time.
 */
export function useCampaignReport(
  { id, state, offers }: Pick<CampaignDetail, 'id' | 'state' | 'offers'>,
  allowed: boolean,
): CampaignReportRead {
  const [read, setRead] = useState<CampaignReport | 'loading' | 'failed'>('loading');
  const wanted = allowed && (state === 'RUNNING' || state === 'ENDED');
  /** Counts the readings: an answer that a later one has overtaken is dropped. */
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = (latest.current += 1);
    const result = await callApi<CampaignReport>('GET', campaignReportPath(id));
    if (turn !== latest.current) return;
    if (result.ok) return setRead(result.body);
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    setRead((before) => (typeof before === 'string' ? 'failed' : before));
  }, [id]);
  useEffect(() => {
    if (!wanted) return;
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load, wanted, state, offers]);

  const retry = useCallback(() => {
    setRead('loading');
    void load();
  }, [load]);
  return { report: wanted ? read : null, retry };
}
