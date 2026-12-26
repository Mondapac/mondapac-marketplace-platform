'use client';

import {
  Button,
  absoluteTime,
  relativeTime,
  RevisionFactsList,
  useKeysetPages,
  type KeysetPage,
  type RevisionFactsItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { callApi } from '../api/client.ts';
import { dayInZone } from '../shared/format.ts';
import { useReturnableText } from './brand-undo-dialog.tsx';
import { API_BRANDS, brandPath, type BrandMerge } from './types.ts';
import { stands } from './use-brand-merges.ts';
import { partsText } from '../shared/intl.ts';

/** One change of a brand (GET catalog/admin/brands/:id/history). Codes, flags and counts only. */
export interface BrandHistoryEntry {
  readonly id: string;
  readonly action: BrandHistoryAction;
  readonly at: string;
  readonly by: {
    readonly kind: 'member' | 'seller' | 'system';
    readonly displayName: string | null;
  };
  readonly status: { readonly before: string | null; readonly after: string | null } | null;
  readonly changed: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly reasonGiven: boolean | null;
  readonly proposedBySeller: boolean | null;
  /** merge-undone: which side this brand was. */
  readonly undo?: { readonly side: string; readonly brandBack: boolean } | null;
}

export type BrandHistoryAction =
  | 'created'
  | 'proposed'
  | 'edited'
  | 'approved'
  | 'archived'
  | 'merged'
  | 'aliases-changed'
  | 'merge-dismissed'
  // Brands upgrade 2.1 and 2.3.
  | 'merged-into'
  | 'merge-undone'
  | 'restored';

export interface BrandHistoryPage {
  readonly items: readonly BrandHistoryEntry[];
  readonly next: string | null;
}

const NO_MERGES: readonly BrandMerge[] = [];
/** Ten changes a page: the card sits in the page's side column. */
const PAGE = 10;
const ACTIONS = new Set<string>([
  'created',
  'proposed',
  'edited',
  'approved',
  'archived',
  'merged',
  'aliases-changed',
  'merge-dismissed',
  'merged-into',
  'merge-undone',
  'restored',
]);
const WHO = new Set(['member', 'seller', 'system']);
const PARTS = new Set([
  'name',
  'slug',
  'summary',
  'originCountry',
  'pictures',
  'headerFocus',
  'seo',
  'translations',
]);
const STATUSES = new Set(['draft', 'active', 'archived']);

const isStatus = (value: unknown): boolean =>
  value === null || (typeof value === 'string' && STATUSES.has(value));

const isEntry = (value: unknown): value is BrandHistoryEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as BrandHistoryEntry;
  const by = row.by as unknown;
  const status = row.status as unknown;
  const counts = row.counts as unknown;
  return (
    typeof row.id === 'string' &&
    ACTIONS.has(row.action) &&
    typeof row.at === 'string' &&
    typeof by === 'object' &&
    by !== null &&
    WHO.has((by as { kind?: unknown }).kind as string) &&
    ((by as { displayName?: unknown }).displayName === null ||
      typeof (by as { displayName?: unknown }).displayName === 'string') &&
    (status === null ||
      (typeof status === 'object' &&
        isStatus((status as { before?: unknown }).before) &&
        isStatus((status as { after?: unknown }).after))) &&
    Array.isArray(row.changed) &&
    (row.changed as readonly unknown[]).every(
      (part) => typeof part === 'string' && PARTS.has(part),
    ) &&
    typeof counts === 'object' &&
    counts !== null &&
    !Array.isArray(counts) &&
    Object.values(counts).every((count) => Number.isSafeInteger(count)) &&
    (row.reasonGiven === null || typeof row.reasonGiven === 'boolean') &&
    (row.proposedBySeller === null || typeof row.proposedBySeller === 'boolean')
  );
};

/** The answer checked; null when malformed. */
export function parseBrandHistory(body: unknown): BrandHistoryPage | null {
  if (typeof body !== 'object' || body === null) return null;
  const page = body as BrandHistoryPage;
  if (!Array.isArray(page.items) || !page.items.every(isEntry)) return null;
  if (page.next !== null && typeof page.next !== 'string') return null;
  return page;
}

/** A merge and its history row are written in one transaction: this far apart at most. */
const SAME_WRITE_MS = 60_000;

/**
 * The merges of each history entry, by the entry's id. The history holds no merge ids, so a merge
 * belongs to the entry of its kind («Merged» on the brand that took the products, «Merged into» on
 * the other) that was written nearest to it; one entry can hold several.
 */
export function mergesByEntry(
  entries: readonly Pick<BrandHistoryEntry, 'id' | 'action' | 'at'>[],
  merges: readonly BrandMerge[],
): ReadonlyMap<string, readonly BrandMerge[]> {
  const found = new Map<string, BrandMerge[]>();
  for (const merge of merges) {
    const action = merge.role === 'source' ? 'merged-into' : 'merged';
    const time = Date.parse(merge.here?.mergedAt ?? merge.mergedAt);
    let best: { readonly id: string; readonly gap: number } | null = null;
    for (const entry of entries) {
      if (entry.action !== action) continue;
      const gap = Math.abs(Date.parse(entry.at) - time);
      if (gap <= SAME_WRITE_MS && (best === null || gap < best.gap)) best = { id: entry.id, gap };
    }
    if (best !== null) found.set(best.id, [...(found.get(best.id) ?? []), merge]);
  }
  return found;
}

/**
 * The History card of the brand page (brands v2 phase 5): the brand's changes as collapsed cards,
 * newest open, ten at a time with "Show older". The audit rows behind it hold no text, so a change
 * says which parts changed and how many, never the old name or spelling. Read again when the brand
 * is saved (`reloadKey`). A merge card names the other brand, says how many products can come back
 * and offers Undo while there is time (brands upgrade 2.5).
 */
export function BrandHistory({
  brandId,
  proposedBySellerName,
  reloadKey,
  zone,
  merges = NO_MERGES,
  onUndo,
}: {
  readonly brandId: string;
  /** The store that proposed the brand, named on its "Proposed" change. */
  readonly proposedBySellerName: string | null;
  /** A change of this (the brand's version) reads the history again. */
  readonly reloadKey: string;
  /** The zone the page shows times in (the Status card's), so both cards agree. */
  readonly zone: string;
  /** The merges the brand took part in, once read. */
  readonly merges?: readonly BrandMerge[];
  /** Opens the Undo confirmation; absent for a reader. */
  readonly onUndo?: ((merge: BrandMerge) => void) | undefined;
}) {
  const t = useTranslations('brands.history');
  const tb = useTranslations('brands');
  const tu = useTranslations('brands.undo');
  const returnable = useReturnableText();
  const locale = useLocale();

  const load = useCallback(
    async (after: string | null): Promise<KeysetPage<BrandHistoryEntry, string> | null> => {
      void reloadKey;
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (after !== null) query.set('after', after);
      const answer = await callApi<unknown>(
        'GET',
        `${API_BRANDS}/${brandId}/history?${query.toString()}`,
      );
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return null;
      }
      const page = answer.ok ? parseBrandHistory(answer.body) : null;
      return page === null ? null : { items: page.items, next: page.next, total: 0 };
    },
    [brandId, reloadKey],
  );
  const pages = useKeysetPages(load);

  const whoOf = (entry: BrandHistoryEntry): string => {
    if (entry.by.kind === 'system') return t('who.system');
    if (entry.by.kind === 'seller') return proposedBySellerName ?? t('who.seller');
    return entry.by.displayName ?? t('who.former');
  };
  const statusOf = (code: string | null) => (code === null ? t('none') : tb(`status.${code}`));

  const titleOf = (entry: BrandHistoryEntry): string => {
    // A seller's draft archived is a proposal turned down (the brand list's own wording).
    if (entry.action === 'archived' && entry.status?.before === 'draft')
      return t('title.turned-down');
    return t(`title.${entry.action}`);
  };

  const summaryOf = (entry: BrandHistoryEntry): string => {
    const count = (key: string) => entry.counts[key] ?? 0;
    switch (entry.action) {
      case 'edited':
        return entry.changed.length === 0
          ? t('summary.edited-nothing')
          : t('summary.edited', {
              parts: partsText(
                entry.changed.map((part) => t(`part.${part}`)),
                locale,
              ),
            });
      case 'archived':
        return entry.status?.before === 'draft' ? t('summary.turned-down') : t('summary.archived');
      case 'approved':
        return entry.proposedBySeller === true
          ? t('summary.approved-proposal')
          : t('summary.approved');
      case 'merged':
        return t('summary.merged', { brands: count('sourceCount') });
      case 'aliases-changed':
        return t('summary.aliases', { added: count('added'), removed: count('removed') });
      case 'merge-dismissed':
        return t('summary.kept-apart', { others: Math.max(count('groupSize') - 1, 1) });
      case 'merge-undone':
        return entry.undo?.side === 'target'
          ? t('summary.merge-undone-target')
          : t('summary.merge-undone-source');
      case 'restored':
        return entry.status?.after === 'draft'
          ? t('summary.restored-draft')
          : t('summary.restored');
      default:
        return t(`summary.${entry.action}`);
    }
  };

  /** What the card shows when opened: never empty, so an open card always says something. */
  const factsOf = (entry: BrandHistoryEntry): RevisionFactsItem['facts'] => {
    // The exact time first: the line above says "2 days ago", and a phone has no hover hint.
    const facts: { label: string; value: string }[] = [
      { label: t('fact.time'), value: absoluteTime(entry.at, locale, zone) },
    ];
    const count = (label: string, key: string) => {
      const value = entry.counts[key];
      if (value !== undefined) facts.push({ label: t(`fact.${label}`), value: String(value) });
    };
    if (entry.status !== null) {
      const { before, after } = entry.status;
      // A new brand's status as it started; any other change's status only when it moved.
      if (before === null) facts.push({ label: t('fact.status'), value: statusOf(after) });
      else if (before !== after) {
        facts.push({
          label: t('fact.status'),
          value: t('fact.from-to', { before: statusOf(before), after: statusOf(after) }),
        });
      }
    }
    if (entry.action === 'archived' && entry.reasonGiven !== null) {
      facts.push({
        label: t('fact.reason'),
        value: entry.reasonGiven ? t('fact.reason-given') : t('fact.reason-none'),
      });
    }
    if (entry.action === 'merged') {
      count('products-moved', 'productsMoved');
      count('spellings-added', 'aliasesAdded');
    }
    if (entry.action === 'merged-into') count('products-moved', 'productsMoved');
    if (entry.action === 'merge-undone') {
      count('products-back', 'productsBack');
      count('products-kept', 'productsKept');
    }
    if (entry.action === 'archived') {
      count('products-unlinked', 'productsUnlinked');
      count('spellings-freed', 'spellingsFreed');
    }
    if (entry.action === 'restored') count('spellings-back', 'spellingsBack');
    if (entry.action === 'aliases-changed') count('products-linked', 'productsLinked');
    if (entry.action === 'merge-dismissed') count('group-size', 'groupSize');
    return facts;
  };

  const byEntry = mergesByEntry(pages.rows, merges);
  const actionsOf = (entry: BrandHistoryEntry): RevisionFactsItem['actions'] => {
    const own = byEntry.get(entry.id);
    if (own === undefined) return undefined;
    return (
      <ul className="m-0 flex w-full list-none flex-col gap-3 p-0 text-sm">
        {own.map((merge) => {
          const other = merge.role === 'source' ? merge.target : merge.source;
          return (
            <li key={merge.mergeId} className="flex flex-col items-start gap-1">
              <span className="wrap-anywhere">
                {t.rich(merge.role === 'source' ? 'merge.into' : 'merge.from', {
                  name: other.name,
                  link: (chunks) => (
                    <a className="text-link underline" href={brandPath(other.id)}>
                      {chunks}
                    </a>
                  ),
                })}
              </span>
              {merge.canUndo ? (
                <>
                  <span>{returnable(merge)}</span>
                  <span className="text-fg-muted">
                    {tu('until', {
                      date: dayInZone(merge.here?.undoUntil ?? merge.mergedAt, locale, zone),
                    })}
                  </span>
                  {onUndo === undefined ? null : (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={tu('open-for', { name: merge.source.name })}
                      onClick={() => onUndo(merge)}
                    >
                      {tu('open')}
                    </Button>
                  )}
                </>
              ) : (
                <span className="text-fg-muted">
                  {!stands(merge)
                    ? merge.here?.undoneAt != null
                      ? t('merge.undone', { date: dayInZone(merge.here.undoneAt, locale, zone) })
                      : tu('not-here')
                    : merge.undoBlockedBy !== null
                      ? t('merge.blocked', { name: merge.target.name })
                      : tu('expired')}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const items = pages.rows.map((entry): RevisionFactsItem => ({
    id: entry.id,
    title: titleOf(entry),
    summary: summaryOf(entry),
    who: whoOf(entry),
    // "2 days ago" keeps who and when on one line in the side column; the exact time, in the
    // page's zone (the Status card's), is the hint.
    when: relativeTime(entry.at, locale),
    whenHint: absoluteTime(entry.at, locale, zone),
    dateTime: entry.at,
    facts: factsOf(entry),
    actions: actionsOf(entry),
  }));

  return (
    // The History tab is the frame and the title: the list stands on its own.
    <RevisionFactsList
      state={pages.state}
      items={items}
      hasMore={pages.hasMore}
      loadingMore={pages.loadingMore}
      moreFailed={pages.moreFailed}
      labels={{
        loading: t('loading'),
        listLabel: t('list'),
        empty: t('empty'),
        error: t('failed'),
        retry: t('retry'),
        loadMore: t('load-more'),
        moreFailed: t('more-failed'),
      }}
      onLoadMore={pages.loadMore}
      onRetry={pages.retry}
    />
  );
}
