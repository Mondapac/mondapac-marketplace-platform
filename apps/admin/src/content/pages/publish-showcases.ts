import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  detailPath,
  isKnownStatus,
  type ShowcaseDetail,
  type ShowcaseStatus,
} from '../showcases/showcase-types.ts';
import type { PageDetail } from './page-types.ts';
import { showcaseIdsOf } from './showcase-info.ts';

// The showcases of a page draft as the publish dialog lists them (page editor design v5, sample
// 10; john's Q2): a draft showcase is ticked to go live with the page; one that cannot (ended,
// archived, a check to fix) says why and stays as it is. The API checks every tick again.

/** What the dialog can do with one showcase of the draft. */
export type PublishShowcaseKind =
  /** Has a draft that can go live with the page: a checkbox, ticked at first. */
  | 'publishable'
  /** Has a draft with a check to fix (a claim, colours, too few items): it stays a draft. */
  | 'blocked'
  /** Its dates have ended or it was archived: buyers see nothing here. */
  | 'ended'
  /** Nothing new to publish: buyers see what they see now (live, paused, scheduled). */
  | 'unchanged'
  /** It could not be read (gone, or the read failed). */
  | 'unknown';

export interface PublishShowcaseRow {
  readonly id: string;
  readonly name: string | null;
  readonly status: ShowcaseStatus | null;
  readonly kind: PublishShowcaseKind;
  readonly endsAt: string | null;
  /** The draft the admin reviews here; sent back with the tick. */
  readonly draft: { readonly versionId: string; readonly updatedAt: string } | null;
}

/** One showcase's row from its detail (`GET storefront/admin/showcases/:id`). */
export function publishRowOf(detail: ShowcaseDetail): PublishShowcaseRow {
  const status = isKnownStatus(detail.status) ? detail.status : null;
  const draft =
    detail.draft === null
      ? null
      : { versionId: detail.draft.id, updatedAt: detail.draft.updatedAt };
  const base = {
    id: detail.id,
    name: detail.internalName,
    status,
    endsAt: detail.endsAt ?? null,
    draft,
  };
  if (status === 'ended' || status === 'archived') return { ...base, kind: 'ended' };
  if (draft === null) return { ...base, kind: 'unchanged' };
  const blocked = detail.checks.some((check) => check.severity === 'block');
  return { ...base, kind: blocked ? 'blocked' : 'publishable' };
}

const unknownRow = (id: string): PublishShowcaseRow => ({
  id,
  name: null,
  status: null,
  kind: 'unknown',
  endsAt: null,
  draft: null,
});

/**
 * The rows of every showcase the draft shows, read when the dialog opens (at most 8 reads).
 * `null` while reading; without the showcase read key nothing is asked and the list is empty.
 */
export function usePublishShowcases(
  page: PageDetail,
  open: boolean,
  canRead: boolean,
): readonly PublishShowcaseRow[] | null {
  const [rows, setRows] = useState<readonly PublishShowcaseRow[] | null>(null);
  const wanted = showcaseIdsOf(page).join(',');
  useEffect(() => {
    if (!open) {
      setRows(null);
      return;
    }
    if (!canRead || wanted === '') {
      setRows([]);
      return;
    }
    let current = true;
    void (async () => {
      const read = await Promise.all(
        wanted.split(',').map(async (id) => {
          const one = await callApi<ShowcaseDetail>('GET', detailPath(id));
          return one.ok ? publishRowOf(one.body) : unknownRow(id);
        }),
      );
      if (current) setRows(read);
    })();
    return () => {
      current = false;
    };
  }, [open, canRead, wanted]);
  return rows;
}
