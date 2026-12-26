'use client';

import { Banner, Card, LoadError, SkeletonRows } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { percentOf } from '../promotions-settings/form.ts';
import type { PreviewState } from './use-preview.ts';
import type { ProgramWords } from './words.tsx';

/** What the points give back of a purchase, and what a month of them would cost (plan R17). */
export function CostCard({
  state,
  words,
  elsewhere,
  onRetry,
}: {
  readonly state: PreviewState;
  readonly words: ProgramWords;
  /** The name of another tab that has the mistake; null: it is in this one, or nowhere. */
  readonly elsewhere: string | null;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('points-program.cost');
  const tl = useTranslations('load');
  const preview =
    state.kind === 'ready' ? state.preview : state.kind === 'loading' ? state.last : null;
  return (
    <Card title={t('title')}>
      {state.kind === 'loading' && preview === null ? (
        <SkeletonRows label={t('loading')} rows={2} />
      ) : state.kind === 'failed' ? (
        <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={onRetry} />
      ) : preview === null || preview.fields.length > 0 ? (
        <p className="text-fg-muted">
          {elsewhere === null ? t('none') : t('none-tab', { tab: elsewhere })}
        </p>
      ) : preview.cost === null ? (
        <Banner tone="info">{t('no-money')}</Banner>
      ) : (
        <div
          aria-busy={state.kind === 'loading'}
          className={`flex flex-col gap-2 ${state.kind === 'loading' ? 'opacity-60' : ''}`}
        >
          <p className="font-medium">
            {preview.cost.lowBps === preview.cost.highBps
              ? t('share-one', { percent: percentOf(preview.cost.highBps) })
              : t('share', {
                  low: percentOf(preview.cost.lowBps),
                  high: percentOf(preview.cost.highBps),
                })}
          </p>
          {preview.month === null ? null : (
            <p>
              {t('month', {
                sales: words.money(preview.month.salesMinor),
                low: words.money(preview.month.lowMinor),
                high: words.money(preview.month.highMinor),
              })}
            </p>
          )}
          {preview.cost.activitiesMinor === null ? null : (
            <p>{t('activities', { most: words.money(preview.cost.activitiesMinor) })}</p>
          )}
          <p className="text-sm text-fg-muted">{t('note')}</p>
        </div>
      )}
    </Card>
  );
}
