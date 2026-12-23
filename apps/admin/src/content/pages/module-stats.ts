'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { LIST_STATS_DAYS, statsSpan } from '../showcases/showcase-stats.ts';
import type { PageDetail } from './page-types.ts';

// How often each module of a page was shown and clicked, as the page editor's module rows say it
// (page editor phase 5; engagement: admin-block-stats.controller.ts). The buyer site counts a
// module as shown once per page view when half of it was on screen, and as clicked when a link
// inside it was followed. The numbers are approximate (anyone can send valid ids), so the rows say
// "about", and nothing here ranks, picks or pays by them. The admin's own preview never counts.

export const BLOCK_STATS_API_PATH = 'engagement/admin/block-stats';

export interface ModuleCounts {
  readonly impressions: number;
  readonly clicks: number;
}

/** What a row can say: still reading, not readable now, or the numbers of the module. */
export type ModuleStats =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | {
      readonly state: 'ready';
      /** The module of the live version; absent from the live version means it is not live yet. */
      readonly live: ReadonlySet<string>;
      readonly byModule: ReadonlyMap<string, ModuleCounts>;
    };

interface StatsAnswer {
  readonly blocks: readonly {
    readonly placementId: string;
    readonly impressions: number;
    readonly clicks: number;
  }[];
}

/** The numbers of every module of a page over the last `days` UTC days; null when not readable. */
export async function readModuleStats(
  pageId: string,
  days: number = LIST_STATS_DAYS,
): Promise<ReadonlyMap<string, ModuleCounts> | null> {
  const span = statsSpan(days);
  const params = new URLSearchParams({ page: pageId, from: span.from, to: span.to });
  const result = await callApi<StatsAnswer>('GET', `${BLOCK_STATS_API_PATH}?${params}`);
  if (!result.ok) return null;
  const blocks: unknown = result.body.blocks;
  if (!Array.isArray(blocks)) return null;
  return new Map(
    (blocks as StatsAnswer['blocks']).map(
      (block) =>
        [block.placementId, { impressions: block.impressions, clicks: block.clicks }] as const,
    ),
  );
}

/** The ids of the modules of the page's live version. */
export function liveModuleIds(page: PageDetail): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const list of Object.values(page.published?.placements ?? {})) {
    for (const placement of list) ids.add(placement.id);
  }
  return ids;
}

/**
 * The numbers for the rows of one page. Nothing is asked without the stats key or for a page that
 * has never been published (no module has been seen by anyone), and then no row says anything.
 */
export function useModuleStatsLoader(page: PageDetail, enabled: boolean): ModuleStats | null {
  const published = page.published !== null && page.id !== null;
  const [read, setRead] = useState<ReadonlyMap<string, ModuleCounts> | 'loading' | 'failed'>(
    'loading',
  );
  useEffect(() => {
    const pageId = page.id;
    if (!enabled || !published || pageId === null) return;
    let current = true;
    void (async () => {
      const answer = await readModuleStats(pageId).catch(() => null);
      if (current) setRead(answer ?? 'failed');
    })();
    return () => {
      current = false;
    };
  }, [enabled, published, page.id]);
  // Edits to the draft change `page`, not what the live version was seen as: no new read for them.
  const live = useMemo(() => liveModuleIds(page), [page]);
  if (!enabled || !published) return null;
  if (read === 'loading' || read === 'failed') return { state: read };
  return { state: 'ready', live, byModule: read };
}

export const ModuleStatsContext = createContext<ModuleStats | null>(null);

/** The numbers of one module row, or null when the editor shows none (no key, never published). */
export function useModuleStats(placementId: string): {
  readonly state: 'loading' | 'failed' | 'not-live' | 'ready';
  readonly counts: ModuleCounts;
} | null {
  const all = useContext(ModuleStatsContext);
  if (all === null) return null;
  const none = { impressions: 0, clicks: 0 };
  if (all.state !== 'ready') return { state: all.state, counts: none };
  if (!all.live.has(placementId)) return { state: 'not-live', counts: none };
  return { state: 'ready', counts: all.byModule.get(placementId) ?? none };
}
