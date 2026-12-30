'use client';

import { DashboardGrid, DashboardLoading, GridItem, KpiCard, StatCardSkeleton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatMinor } from './money.ts';
import type { CreditSummary } from './types.ts';

const TILES = [
  { id: 'owed', icon: 'wallet', tile: 'blue', phoneSpan: 6 },
  { id: 'expires-soon', icon: 'clock', tile: 'violet', phoneSpan: 6 },
  { id: 'waiting', icon: 'calendar', tile: 'slate', phoneSpan: 12 },
] as const;

/**
 * The three figures above the Store credit list, for the whole Market: what customers hold, what of
 * it ends within 30 days, and what waits for a second admin. They read on their own, so the list
 * works without them. `version` moves after each action of the page: the figures are read again,
 * and the old ones stay until the answer. A figure that could not be read never shows as zero.
 */
export function StoreCreditTiles({ version }: { readonly version: number }) {
  const t = useTranslations('wallet.tiles');
  const locale = useLocale();
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const ticket = ++latest.current;
    void callApi<CreditSummary>('GET', 'wallet/admin/credit-summary').then((result) => {
      if (ticket !== latest.current) return;
      if (result.ok) setSummary(result.body);
      else if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setFailed(!result.ok);
    });
  }, [version]);

  const amountOf = (id: (typeof TILES)[number]['id'], shown: CreditSummary): string =>
    formatMinor(
      id === 'owed' ? shown.owed : id === 'waiting' ? shown.waiting : shown.expiresSoon,
      shown.currency,
      locale,
    );
  return (
    <DashboardLoading label={t('loading')}>
      <DashboardGrid>
        {TILES.map(({ id, icon, tile, phoneSpan }) => {
          const label = t(`${id}.label`);
          const card = {
            icon,
            tile,
            label,
            definition: t(`${id}.means`),
            definitionLabel: t('what', { label }),
          };
          return (
            <GridItem key={id} span={4} tabletSpan={4} phoneSpan={phoneSpan} mobileOrder="page">
              {failed ? (
                <KpiCard
                  {...card}
                  scope={id === 'waiting' ? '' : t(`${id}.scope`)}
                  error={t('failed')}
                />
              ) : summary === null ? (
                <StatCardSkeleton as="div" icon={icon} label={label} stalledLabel={t('failed')} />
              ) : (
                <KpiCard
                  {...card}
                  value={amountOf(id, summary)}
                  scope={
                    id === 'waiting'
                      ? t('waiting.scope', { count: summary.waitingCount })
                      : t(`${id}.scope`)
                  }
                  {...(id === 'waiting' ? { href: '/store-credit?view=pending' } : {})}
                />
              )}
            </GridItem>
          );
        })}
      </DashboardGrid>
    </DashboardLoading>
  );
}
