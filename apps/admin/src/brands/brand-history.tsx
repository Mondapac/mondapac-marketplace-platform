'use client';

import {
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
import { API_BRANDS } from './types.ts';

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

/**
 * The History card of the brand page (brands v2 phase 5): the brand's changes as collapsed cards,
 * newest open, ten at a time with "Show older". The audit rows behind it hold no text, so a change
 * says which parts changed and how many, never the old name or spelling. Read again when the brand
 * is saved (`reloadKey`).
 */
export function BrandHistory({
  brandId,
  proposedBySellerName,
  reloadKey,
  zone,
}: {
  readonly brandId: string;
  /** The store that proposed the brand, named on its "Proposed" change. */
  readonly proposedBySellerName: string | null;
  /** A change of this (the brand's version) reads the history again. */
  readonly reloadKey: string;
  /** The zone the page shows times in (the Status card's), so both cards agree. */
  readonly zone: string;
}) {
  const t = useTranslations('brands.history');
  const tb = useTranslations('brands');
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
              parts: entry.changed.map((part) => t(`part.${part}`)).join(' · '),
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
