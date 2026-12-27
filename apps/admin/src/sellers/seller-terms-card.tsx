'use client';

import { Badge, Card, LoadError } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { dayInZone } from '../shared/format.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { SellerTermsState } from './seller-terms-types.ts';

const TONE = { none: 'neutral', asked: 'attention', stopped: 'critical' } as const;

/**
 * "New Seller terms" on the Business tab of a seller (lawyer's answer 10): what it is asked to accept,
 * until when, and what follows. Only the store owner can accept, so there is nothing to press here.
 */
export function SellerTermsCard({
  view,
  now,
}: {
  /** Milliseconds since the epoch, read by the server. */
  readonly now: number;
  /** Null: not read. */ readonly view: SellerTermsState | null;
}) {
  const t = useTranslations('sellers.seller-terms');
  const locale = useLocale();
  const instant = useInstant();
  const request = view?.request ?? null;
  const lastDay =
    request === null
      ? ''
      : dayInZone(new Date(Date.parse(request.dueAt) - 1).toISOString(), locale, request.timeZone);
  const after = (asked: NonNullable<SellerTermsState['request']>): string => {
    if (view?.state === 'stopped') return t('stopped', { date: lastDay });
    const late = Date.parse(asked.dueAt) <= now;
    if (asked.stops && late && !asked.told) return t('late-not-told', { date: lastDay });
    if (asked.stops) return t('stops', { date: lastDay });
    return t(late ? 'late' : 'reminder', { date: lastDay });
  };
  return (
    <Card title={t('title')}>
      {view === null ? (
        <LoadError message={t('unavailable')} retryLabel={t('retry')} className="p-0" />
      ) : (
        <div className="flex flex-col gap-3">
          <div>
            <Badge tone={TONE[view.state]}>{t(`state.${view.state}`)}</Badge>
          </div>
          {request === null ? null : (
            <>
              <p className="m-0">
                {t('asked', { version: request.versionNo, date: instant(request.askedAt) })}
              </p>
              <p className="m-0">{after(request)}</p>
              {request.told ? null : <p className="m-0">{t('not-told')}</p>}
            </>
          )}
          {view.accepted === null ? null : (
            <p className="m-0 text-fg-muted">
              {t('accepted', {
                version: view.accepted.versionNo,
                date: instant(view.accepted.at),
              })}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
