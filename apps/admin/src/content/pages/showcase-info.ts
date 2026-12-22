import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  SHOWCASES_API_PATH,
  detailPath,
  isKnownStatus,
  type ShowcaseContent,
  type ShowcaseDetail,
  type ShowcaseStatus,
} from '../showcases/showcase-types.ts';
import type { PageDetail } from './page-types.ts';

/** The list row of `GET storefront/admin/showcases` as far as the page editor reads it. */
export interface ShowcaseListItem {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: string;
  readonly layout: string | null;
  readonly health: {
    readonly shown: string;
    readonly reason: string | null;
    readonly itemCount: number;
  } | null;
}

/** Why a showcase on a page shows nothing to buyers now; the key of its words. */
export type NotShownReason =
  | 'draft'
  | 'paused'
  | 'ended'
  | 'archived'
  | 'scheduled'
  | 'too-few'
  | 'source-unavailable'
  | 'missing';

/** What the page editor says about one showcase module of the draft. */
export interface ShowcaseRowInfo {
  readonly name: string | null;
  readonly status: ShowcaseStatus | null;
  readonly layout: string | null;
  readonly reason: NotShownReason | null;
  /** Items buyers saw at the last health check of a live showcase. */
  readonly count: number | null;
  /** The showcase shows its fallback at the moment. */
  readonly fallback: boolean;
}

const NOT_SERVED: Readonly<Record<string, NotShownReason>> = {
  draft: 'draft',
  paused: 'paused',
  ended: 'ended',
  archived: 'archived',
  scheduled: 'scheduled',
};

/** The words of a showcase's row, from its status and the last health check. */
export function rowInfoOf(item: ShowcaseListItem): ShowcaseRowInfo {
  const status = isKnownStatus(item.status) ? item.status : null;
  const base = { name: item.internalName, status, layout: item.layout };
  const unserved = NOT_SERVED[item.status];
  if (unserved !== undefined) return { ...base, reason: unserved, count: null, fallback: false };
  const health = item.health;
  if (health === null) return { ...base, reason: null, count: null, fallback: false };
  if (health.shown === 'hidden') {
    const reason = health.reason === 'source-unavailable' ? 'source-unavailable' : 'too-few';
    return { ...base, reason, count: 0, fallback: false };
  }
  return { ...base, reason: null, count: health.itemCount, fallback: health.shown === 'fallback' };
}

export const MISSING_INFO: ShowcaseRowInfo = {
  name: null,
  status: null,
  layout: null,
  reason: 'missing',
  count: null,
  fallback: false,
};

/** The showcase ids of a page draft's showcase modules. */
export function showcaseIdsOf(page: PageDetail): readonly string[] {
  const ids = new Set<string>();
  for (const placement of Object.values(page.draft.placements).flat()) {
    const id = placement.config.showcaseId;
    if (placement.module === 'showcase' && typeof id === 'string') ids.add(id);
  }
  return [...ids];
}

const LIST_ROWS = 100;

/** The showcases of the library, newest first (what the picker offers, up to one page of them). */
export async function readLibrary(): Promise<{
  readonly items: readonly ShowcaseListItem[];
  readonly total: number;
} | null> {
  const result = await callApi<{ items: ShowcaseListItem[]; total: number }>(
    'GET',
    `${SHOWCASES_API_PATH}?pageSize=${LIST_ROWS}`,
  );
  return result.ok ? { items: result.body.items, total: result.body.total } : null;
}

/**
 * Name, status and reason of every showcase the draft holds. A showcase the list did not return
 * (a large library) is read on its own; one that cannot be found says so. Without the read key
 * nothing is asked and the rows stay plain.
 */
export function useShowcaseInfo(
  page: PageDetail,
  enabled: boolean,
): ReadonlyMap<string, ShowcaseRowInfo> {
  const [info, setInfo] = useState<ReadonlyMap<string, ShowcaseRowInfo>>(new Map());
  const wanted = showcaseIdsOf(page).join(',');
  useEffect(() => {
    if (!enabled || wanted === '') return;
    let current = true;
    void (async () => {
      const ids = wanted.split(',');
      const next = new Map<string, ShowcaseRowInfo>();
      const library = await readLibrary();
      for (const item of library?.items ?? []) next.set(item.id, rowInfoOf(item));
      if (library !== null) {
        for (const id of ids.filter((one) => !next.has(one))) {
          const one = await callApi<ShowcaseDetail>('GET', detailPath(id));
          if (!one.ok) {
            if (one.failure.status === 404) next.set(id, MISSING_INFO);
            continue;
          }
          next.set(
            id,
            rowInfoOf({
              id,
              content: one.body.content,
              internalName: one.body.internalName,
              status: one.body.status,
              layout: one.body.live?.config?.layout ?? one.body.draft?.config?.layout ?? null,
              health: null,
            }),
          );
        }
      }
      if (current) setInfo(next);
    })();
    return () => {
      current = false;
    };
  }, [enabled, wanted]);
  return info;
}
