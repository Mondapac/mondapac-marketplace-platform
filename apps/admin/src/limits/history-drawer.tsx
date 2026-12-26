'use client';

import {
  Badge,
  relativeTime,
  SettingsHistoryDrawer,
  useSettingsHistory,
  type SettingsHistoryItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { LimitChange, LimitHistory, LimitUnit, LimitWords } from './types.ts';
import { useLimitText } from './use-limit-text.ts';

const STATE_TONE = { cancelled: 'neutral', waiting: 'attention', scheduled: 'info' } as const;

/** The latest changes of a module's limits: who, before and after, the reason and what became of it. */
export function useLimitHistory({
  path,
  currency,
  unitOf,
  wordsOf,
}: {
  readonly path: string;
  readonly currency: string;
  readonly unitOf: (setting: string) => LimitUnit;
  readonly wordsOf: (setting: string) => LimitWords;
}) {
  const t = useTranslations('settings.history');
  const own = useTranslations('limits.history');
  const reasonLabel = useTranslations('limits')('reason');
  const locale = useLocale();
  const instant = useInstant();
  const text = useLimitText(currency);
  const load = useCallback(async () => {
    const result = await callApi<LimitHistory>('GET', `${path}/history`);
    if (result.ok) return { items: result.body.changes, next: null };
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return null;
  }, [path]);
  const history = useSettingsHistory<LimitChange>(load);

  const nameOf = (name: string | null) => name ?? t('who-unnamed');
  const factsOf = (change: LimitChange) => [
    ...(change.approvedAt === null
      ? []
      : [own('approved', { who: nameOf(change.approvedBy), when: instant(change.approvedAt) })]),
    ...(change.startsAt === null || change.cancelledAt !== null
      ? []
      : [
          own(Date.parse(change.startsAt) > Date.now() ? 'starts' : 'started', {
            when: instant(change.startsAt),
          }),
        ]),
    ...(change.cancelledAt === null
      ? []
      : [
          own('cancelled', {
            who: nameOf(change.cancelledBy),
            when: instant(change.cancelledAt),
            reason: change.cancelReason ?? '',
          }),
        ]),
  ];
  const stateOf = (change: LimitChange) => {
    if (change.cancelledAt !== null) return 'cancelled';
    if (change.startsAt === null) return 'waiting';
    return Date.parse(change.startsAt) > Date.now() ? 'scheduled' : null;
  };

  const items = history.rows.map((change): SettingsHistoryItem => {
    const state = stateOf(change);
    const unit = unitOf(change.setting);
    return {
      id: change.id,
      who: nameOf(change.requestedBy),
      when: instant(change.requestedAt),
      whenHint: relativeTime(change.requestedAt, locale),
      dateTime: change.requestedAt,
      what: wordsOf(change.setting).name,
      badges:
        state === null ? undefined : (
          <Badge tone={STATE_TONE[state]}>{own(`state.${state}`)}</Badge>
        ),
      changes: [
        {
          label: wordsOf(change.setting).name,
          before: change.before === null ? t('empty-value') : text(change.before, unit),
          after: text(change.amount, unit),
        },
      ],
      actions: (
        <div className="flex flex-col gap-1 text-sm wrap-anywhere">
          <p className="m-0 whitespace-pre-line">
            <span className="text-fg-muted">{reasonLabel}: </span>
            <bdi>{change.reason}</bdi>
          </p>
          {factsOf(change).map((fact) => (
            <p key={fact} className="m-0 text-fg-muted">
              {fact}
            </p>
          ))}
        </div>
      ),
    };
  });

  const drawer = (
    <SettingsHistoryDrawer
      open={history.open}
      onClose={history.close}
      onLoadMore={() => void history.more()}
      onRetry={() => void history.retry()}
      state={
        history.phase === 'ready'
          ? {
              kind: 'ready',
              items,
              hasMore: history.hasMore,
              loadingMore: history.loadingMore,
              moreFailed: history.moreFailed,
            }
          : { kind: history.phase }
      }
      labels={{
        title: own('title'),
        close: t('close'),
        loading: t('loading'),
        emptyTitle: t('empty-title'),
        emptyBody: own('empty-body'),
        error: t('error'),
        retry: t('retry'),
        loadMore: t('load-more'),
        moreFailed: t('more-failed'),
        setting: t('setting'),
        before: t('before'),
        after: t('after'),
      }}
    />
  );
  return { show: history.show, drawer };
}
