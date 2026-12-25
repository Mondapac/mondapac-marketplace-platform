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
  onRetry,
}: {
  readonly state: PreviewState;
  readonly words: ProgramWords;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('points-program.cost');
  const tl = useTranslations('load');
  const preview = state.kind === 'ready' ? state.preview : null;
  return (
    <Card title={t('title')}>
      {state.kind === 'loading' ? (
        <SkeletonRows label={t('loading')} rows={2} />
      ) : state.kind === 'failed' ? (
        <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={onRetry} />
      ) : preview === null || preview.fields.length > 0 ? (
        <p className="text-fg-muted">{t('none')}</p>
      ) : preview.cost === null ? (
        <Banner tone="info">{t('no-money')}</Banner>
      ) : (
        <div className="flex flex-col gap-2">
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
          <p className="text-sm text-fg-muted">{t('note')}</p>
        </div>
      )}
    </Card>
  );
}
