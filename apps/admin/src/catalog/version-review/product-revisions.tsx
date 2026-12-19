'use client';

import {
  absoluteTime,
  Badge,
  Card,
  relativeTime,
  RevisionFactsList,
  useKeysetPages,
  type KeysetPage,
  type RevisionFactsItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { callApi } from '../../api/client.ts';
import { revisionHref } from '../review-queue-params.ts';

/** Who sent or decided a revision (GET catalog/admin/products/:id/revision-history). */
export interface RevisionActor {
  readonly kind: 'member' | 'platform' | 'seller' | 'system' | 'team';
  readonly displayName: string | null;
}

/** One revision of the product's history. Codes and instants; names already allowed for admins. */
export interface ProductRevisionEntry {
  readonly revisionId: string;
  readonly no: number;
  readonly kind: string;
  readonly at: string;
  readonly by: RevisionActor;
  readonly actingAs: boolean;
  readonly reasons: readonly string[];
  readonly current: 'published' | 'pending' | null;
  readonly decision: {
    readonly outcome: string;
    readonly publishKind: string | null;
    readonly supersededCause: string | null;
    readonly reasonCode: string | null;
    readonly at: string;
    readonly by: RevisionActor;
  } | null;
}

/** A page of revisions; one route answer. */
export interface ProductRevisionPage {
  readonly items: readonly ProductRevisionEntry[];
  readonly next: number | null;
  readonly total: number;
}

const PAGE = 20;
const ACTORS = new Set(['member', 'platform', 'seller', 'system', 'team']);

const isActor = (value: unknown): value is RevisionActor =>
  typeof value === 'object' &&
  value !== null &&
  ACTORS.has((value as RevisionActor).kind) &&
  ((value as RevisionActor).displayName === null ||
    typeof (value as RevisionActor).displayName === 'string');

const isEntry = (value: unknown): value is ProductRevisionEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as ProductRevisionEntry;
  const decision = row.decision as unknown;
  return (
    typeof row.revisionId === 'string' &&
    Number.isInteger(row.no) &&
    typeof row.kind === 'string' &&
    typeof row.at === 'string' &&
    isActor(row.by) &&
    typeof row.actingAs === 'boolean' &&
    Array.isArray(row.reasons) &&
    row.reasons.every((reason) => typeof reason === 'string') &&
    (row.current === null || row.current === 'published' || row.current === 'pending') &&
    (decision === null ||
      (typeof decision === 'object' &&
        typeof (decision as { outcome?: unknown }).outcome === 'string' &&
        typeof (decision as { at?: unknown }).at === 'string' &&
        isActor((decision as { by?: unknown }).by)))
  );
};

/** The answer checked; null when malformed. */
export function parseRevisionPage(body: unknown): ProductRevisionPage | null {
  if (typeof body !== 'object' || body === null) return null;
  const page = body as ProductRevisionPage;
  if (!Array.isArray(page.items) || !page.items.every(isEntry)) return null;
  if (page.next !== null && !Number.isInteger(page.next)) return null;
  if (!Number.isInteger(page.total)) return null;
  return page;
}

const OUTCOME_TONE: Readonly<Record<string, 'success' | 'critical' | 'neutral'>> = {
  published: 'success',
  'changes-requested': 'critical',
  superseded: 'neutral',
};

/**
 * The History card of a product version review (revision history phase 4): every revision of the
 * product as a collapsed card, newest first and twenty at a time, with who sent it (the store, an
 * admin by name, an admin acting as the seller), when, what review-sensitive fields it changed and
 * what became of it. "Compare with published" opens the version review of that revision.
 */
export function ProductRevisions({
  productId,
  thisRevisionId,
  storeName,
}: {
  readonly productId: string;
  /** The revision this page reviews: marked, and not linked to itself. */
  readonly thisRevisionId: string;
  readonly storeName: string | null;
}) {
  const t = useTranslations('catalog.version.history');
  const tq = useTranslations('catalog.queue.reason');
  const td = useTranslations('catalog.version.decision');
  const locale = useLocale();

  const load = useCallback(
    async (before: number | null): Promise<KeysetPage<ProductRevisionEntry, number> | null> => {
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (before !== null) query.set('before', String(before));
      const answer = await callApi<unknown>(
        'GET',
        `catalog/admin/products/${productId}/revision-history?${query.toString()}`,
      );
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return null;
      }
      return answer.ok ? parseRevisionPage(answer.body) : null;
    },
    [productId],
  );
  const pages = useKeysetPages(load);

  const actor = (by: RevisionActor, actingAs = false): string => {
    const name =
      by.kind === 'seller'
        ? (storeName ?? t('who.seller'))
        : by.kind === 'system'
          ? t('who.system')
          : by.kind === 'platform'
            ? t('who.platform')
            : (by.displayName ?? t('who.former'));
    return actingAs ? t('who.acting', { name }) : name;
  };
  const reasonLabel = (code: string) => (tq.has(code) ? tq(code) : code);
  const kindLabel = (kind: string) => (t.has(`kind.${kind}`) ? t(`kind.${kind}`) : kind);

  const summaryOf = (entry: ProductRevisionEntry): string => {
    if (entry.kind !== 'submission') return kindLabel(entry.kind);
    const changed = entry.reasons.filter((reason) => reason !== 'never-published');
    if (entry.no === 1 || entry.reasons.includes('never-published')) {
      return changed.length === 0
        ? t('summary.created')
        : t('summary.created-with', { fields: changed.map(reasonLabel).join(', ') });
    }
    return changed.length === 0
      ? t('summary.details')
      : t('summary.changed', { fields: changed.map(reasonLabel).join(', ') });
  };

  const items = pages.rows.map((entry): RevisionFactsItem => {
    const decision = entry.decision;
    const facts: { label: string; value: string }[] = [
      { label: t('fact.kind'), value: kindLabel(entry.kind) },
    ];
    if (decision === null) {
      facts.push({
        label: t('fact.decision'),
        value: entry.current === 'pending' ? t('waiting') : t('no-decision'),
      });
    } else {
      facts.push({
        label: t('fact.decision'),
        value: t('decided', {
          outcome: t.has(`outcome.${decision.outcome}`)
            ? t(`outcome.${decision.outcome}`)
            : decision.outcome,
          who: actor(decision.by),
          at: absoluteTime(decision.at, locale),
        }),
      });
      if (decision.reasonCode !== null) {
        facts.push({
          label: t('fact.reason'),
          value: td.has(`reason-code.${decision.reasonCode}`)
            ? td(`reason-code.${decision.reasonCode}`)
            : decision.reasonCode,
        });
      }
    }
    const isThis = entry.revisionId === thisRevisionId;
    const outcome = decision?.outcome;
    return {
      id: entry.revisionId,
      title: t('entry', { number: entry.no }),
      badges: (
        <>
          {entry.current === 'published' ? <Badge tone="success">{t('live')}</Badge> : null}
          {entry.current === 'pending' ? <Badge tone="attention">{t('waiting')}</Badge> : null}
          {entry.current === null && outcome !== undefined ? (
            <Badge tone={OUTCOME_TONE[outcome] ?? 'neutral'}>
              {t.has(`outcome.${outcome}`) ? t(`outcome.${outcome}`) : outcome}
            </Badge>
          ) : null}
          {isThis ? <Badge tone="info">{t('this')}</Badge> : null}
        </>
      ),
      summary: summaryOf(entry),
      who: actor(entry.by, entry.actingAs),
      when: absoluteTime(entry.at, locale),
      whenHint: relativeTime(entry.at, locale),
      dateTime: entry.at,
      facts,
      actions:
        isThis || entry.current === 'published' ? undefined : (
          <a
            className="text-sm font-medium text-link underline"
            href={revisionHref({ productId, revisionId: entry.revisionId })}
          >
            {t('compare')}
          </a>
        ),
    };
  });

  return (
    <Card title={t('title')}>
      <RevisionFactsList
        state={pages.state}
        items={items}
        hasMore={pages.hasMore}
        loadingMore={pages.loadingMore}
        moreFailed={pages.moreFailed}
        labels={{
          loading: t('loading'),
          empty: t('none'),
          error: t('failed'),
          retry: t('retry'),
          loadMore: t('load-more'),
          moreFailed: t('more-failed'),
          showing: t('showing', { shown: pages.rows.length, total: pages.total }),
        }}
        onLoadMore={pages.loadMore}
        onRetry={pages.retry}
      />
    </Card>
  );
}
