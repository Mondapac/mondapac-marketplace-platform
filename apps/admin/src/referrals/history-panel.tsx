'use client';

import { Button, Card, LoadError, SidePanel, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { ProgramBadges, TermsSummary } from './referral-words.tsx';
import { PROGRAM_PATH, type TermsVersion, type TermsVersions } from './types.ts';

/** Every published version of the reward, the newest first, with who published it. */
export function HistoryPanel({
  currency,
  zone,
  nameOf,
  onClose,
}: {
  readonly currency: string;
  readonly zone: string;
  readonly nameOf?: ((promotionId: string) => string | undefined) | undefined;
  readonly onClose: () => void;
}) {
  const t = useTranslations('buyer-referral.history');
  const tl = useTranslations('load');
  const locale = useLocale();
  const [items, setItems] = useState<readonly TermsVersion[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  const load = useCallback(async (before: number | null) => {
    setState('loading');
    const result = await callApi<TermsVersions>(
      'GET',
      `${PROGRAM_PATH}/versions${before === null ? '' : `?before=${before}`}`,
    );
    if (result.ok) {
      setItems((now) => (before === null ? result.body.items : [...now, ...result.body.items]));
      setNext(result.body.next);
      setState('ready');
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setState('failed');
  }, []);
  useEffect(() => void load(null), [load]);

  return (
    <SidePanel open onClose={onClose} title={t('title')} closeLabel={t('close')}>
      <div className="flex flex-col gap-4">
        <p className="text-fg-muted">{t('body')}</p>
        {items.map((one) => (
          <Card key={one.id} title={t('version', { version: one.version })}>
            <div className="flex flex-col gap-1">
              <ProgramBadges {...one} />
              <p className="text-sm text-fg-muted">
                {t('published', {
                  when: formatInstantInZone(one.publishedAt, locale, zone),
                  who: one.publishedByName ?? t('unknown'),
                })}
              </p>
            </div>
            <TermsSummary terms={one} currency={currency} nameOf={nameOf} />
          </Card>
        ))}
        {state === 'loading' ? <SkeletonRows label={t('loading')} rows={4} /> : null}
        {state === 'failed' ? (
          <LoadError
            message={t('failed')}
            retryLabel={tl('retry')}
            onRetry={() => void load(items.at(-1)?.version ?? null)}
          />
        ) : null}
        {state === 'ready' && next !== null ? (
          <Button variant="secondary" onClick={() => void load(next)}>
            {t('more')}
          </Button>
        ) : null}
      </div>
    </SidePanel>
  );
}
