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
import { useCallback, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useTaxCodeLabel } from './tax-category-options.ts';

/**
 * Who sent or decided a version (GET catalog/seller/products/:id/revision-history): a member of the
 * shop's own team by name, Mondapac staff as `platform` with no name.
 */
export interface VersionActor {
  readonly kind: 'member' | 'platform' | 'seller' | 'system' | 'team';
  readonly displayName: string | null;
}

export interface ProductVersionEntry {
  readonly revisionId: string;
  readonly no: number;
  readonly kind: string;
  readonly at: string;
  readonly by: VersionActor;
  readonly reasons: readonly string[];
  readonly current: 'published' | 'pending' | null;
  readonly decision: {
    readonly outcome: string;
    readonly publishKind?: string | null;
    readonly supersededCause?: string | null;
    readonly reasonCode: string | null;
    readonly at: string;
    readonly by: VersionActor;
  } | null;
  /** Only a tax category Mondapac corrected; absent from an API that does not know it yet. */
  readonly taxCorrection?: {
    readonly fromTaxCode: string;
    readonly toTaxCode: string;
    readonly reason: string;
  } | null;
}

export interface ProductVersionPage {
  readonly items: readonly ProductVersionEntry[];
  readonly next: number | null;
  readonly total: number;
}

const PAGE = 20;
const ACTORS = new Set(['member', 'platform', 'seller', 'system', 'team']);

const isActor = (value: unknown): value is VersionActor =>
  typeof value === 'object' &&
  value !== null &&
  ACTORS.has((value as VersionActor).kind) &&
  ((value as VersionActor).displayName === null ||
    typeof (value as VersionActor).displayName === 'string');

const isTaxCorrection = (value: unknown): boolean =>
  value == null ||
  (typeof value === 'object' &&
    ['fromTaxCode', 'toTaxCode', 'reason'].every(
      (key) => typeof (value as Record<string, unknown>)[key] === 'string',
    ));

const isEntry = (value: unknown): value is ProductVersionEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as ProductVersionEntry;
  const decision = row.decision as unknown;
  return (
    typeof row.revisionId === 'string' &&
    Number.isInteger(row.no) &&
    typeof row.kind === 'string' &&
    typeof row.at === 'string' &&
    isActor(row.by) &&
    Array.isArray(row.reasons) &&
    row.reasons.every((reason) => typeof reason === 'string') &&
    (row.current === null || row.current === 'published' || row.current === 'pending') &&
    isTaxCorrection(row.taxCorrection) &&
    (decision === null ||
      (typeof decision === 'object' &&
        typeof (decision as { outcome?: unknown }).outcome === 'string' &&
        typeof (decision as { at?: unknown }).at === 'string' &&
        isActor((decision as { by?: unknown }).by)))
  );
};

/** The answer checked; null when malformed. */
export function parseVersionPage(body: unknown): ProductVersionPage | null {
  if (typeof body !== 'object' || body === null) return null;
  const page = body as ProductVersionPage;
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
 * The History of one of the seller's products (revision history phase 4): every version as a
 * collapsed card, newest first and twenty at a time, with who sent it (a member of the team by
 * name, "Mondapac team" for our staff, never an admin's name), when, what review-sensitive fields
 * it changed and what became of it.
 */
export function ProductRevisions({ productId }: { readonly productId: string }) {
  const t = useTranslations('catalog.history');
  const locale = useLocale();
  const taxLabel = useTaxCodeLabel();

  const load = useCallback(
    async (before: number | null): Promise<KeysetPage<ProductVersionEntry, number> | null> => {
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (before !== null) query.set('before', String(before));
      const answer = await callApi<unknown>(
        'GET',
        `catalog/seller/products/${productId}/revision-history?${query.toString()}`,
      );
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return null;
      }
      return answer.ok ? parseVersionPage(answer.body) : null;
    },
    [productId],
  );
  const pages = useKeysetPages(load);

  // Who, as the first words of the line ("Your team") and inside a sentence ("by your team").
  const actor = (by: VersionActor, inSentence = false): string => {
    const who = inSentence ? 'who-in' : 'who';
    return by.kind === 'platform'
      ? t(`${who}.platform`)
      : by.kind === 'system'
        ? t(`${who}.system`)
        : by.kind === 'team' || by.kind === 'seller'
          ? t(`${who}.team`)
          : (by.displayName ?? t(`${who}.former`));
  };
  const fieldLabel = (code: string) => (t.has(`field.${code}`) ? t(`field.${code}`) : code);
  const kindLabel = (kind: string) => (t.has(`kind.${kind}`) ? t(`kind.${kind}`) : kind);
  const outcomeLabel = (outcome: string) =>
    t.has(`outcome.${outcome}`) ? t(`outcome.${outcome}`) : outcome;

  const summaryOf = (entry: ProductVersionEntry): string => {
    if (entry.kind !== 'submission') return kindLabel(entry.kind);
    const changed = entry.reasons.filter(
      (reason) => reason !== 'never-published' && reason !== 'approval-required',
    );
    if (entry.no === 1 || entry.reasons.includes('never-published')) return t('summary.created');
    return changed.length === 0
      ? t('summary.details')
      : t('summary.changed', { fields: changed.map(fieldLabel).join(', ') });
  };

  // "Published by the Mondapac team · 18 Dec 2026, 10:45 am": the time never breaks across lines.
  const decisionOf = (decision: NonNullable<ProductVersionEntry['decision']>): ReactNode => {
    const what =
      decision.outcome === 'published' && decision.publishKind === 'auto'
        ? t('decision.auto')
        : decision.outcome === 'superseded' &&
            typeof decision.supersededCause === 'string' &&
            t.has(`decision.superseded.${decision.supersededCause}`)
          ? t(`decision.superseded.${decision.supersededCause}`, {
              who: actor(decision.by, true),
            })
          : decision.by.kind === 'system'
            ? outcomeLabel(decision.outcome)
            : t('decision.by', {
                outcome: outcomeLabel(decision.outcome),
                who: actor(decision.by, true),
              });
    return (
      <>
        {what}
        <span aria-hidden="true"> · </span>
        <time dateTime={decision.at} className="whitespace-nowrap">
          {absoluteTime(decision.at, locale)}
        </time>
      </>
    );
  };

  const items = pages.rows.map((entry): RevisionFactsItem => {
    const { decision } = entry;
    const facts: { label: string; value: ReactNode }[] = [];
    const { taxCorrection } = entry;
    if (taxCorrection != null) {
      facts.push(
        {
          label: t('fact.tax-category'),
          value: t('tax-change', {
            from: taxLabel(taxCorrection.fromTaxCode),
            to: taxLabel(taxCorrection.toTaxCode),
          }),
        },
        { label: t('fact.tax-reason'), value: taxCorrection.reason },
      );
    }
    if (decision !== null) {
      facts.push({ label: t('fact.decision'), value: decisionOf(decision) });
      if (decision.reasonCode !== null) {
        facts.push({
          label: t('fact.reason'),
          value: t.has(`reason.${decision.reasonCode}`)
            ? t(`reason.${decision.reasonCode}`)
            : t('reason.other'),
        });
      }
    } else {
      // Waiting, or replaced before anyone decided: the card never opens on nothing.
      facts.push({
        label: t('fact.decision'),
        value: entry.current === 'pending' ? t('pending') : t('no-decision'),
      });
    }
    const outcome = decision?.outcome;
    return {
      id: entry.revisionId,
      title: t('entry', { number: entry.no }),
      badges:
        entry.current === 'published' ? (
          <Badge tone="success">{t('live')}</Badge>
        ) : entry.current === 'pending' ? (
          <Badge tone="attention">{t('waiting')}</Badge>
        ) : outcome === undefined ? undefined : (
          <Badge tone={OUTCOME_TONE[outcome] ?? 'neutral'}>{outcomeLabel(outcome)}</Badge>
        ),
      summary: summaryOf(entry),
      who: actor(entry.by),
      when: absoluteTime(entry.at, locale),
      whenHint: relativeTime(entry.at, locale),
      dateTime: entry.at,
      facts,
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
          listLabel: t('list'),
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
