'use client';

import { Badge, Button, Card, LoadError, SidePanel, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { POINTS_PROGRAM_PATH, type ProgramHistory, type ProgramHistoryItem } from './types.ts';
import { ProgramSummary, type ProgramWords } from './words.tsx';

/** Every published version, the newest first, with who published it. */
export function HistoryPanel({
  inForce,
  waiting,
  words,
  zone,
  onClose,
}: {
  readonly inForce: number | null;
  readonly waiting: number | null;
  readonly words: ProgramWords;
  readonly zone: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('points-program.history');
  const tl = useTranslations('load');
  const locale = useLocale();
  const [items, setItems] = useState<readonly ProgramHistoryItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  const load = useCallback(async (before: number | null) => {
    setState('loading');
    const result = await callApi<ProgramHistory>(
      'GET',
      `${POINTS_PROGRAM_PATH}/versions${before === null ? '' : `?before=${before}`}`,
    );
    if (result.ok) {
      setItems((now) => (before === null ? result.body.items : [...now, ...result.body.items]));
      setNext(result.body.next);
      setState('ready');
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setState('failed');
  }, []);
  useEffect(() => void load(null), [load]);
  const when = (iso: string) => formatInstantInZone(iso, locale, zone);

  return (
    <SidePanel open onClose={onClose} title={t('title')} closeLabel={t('close')}>
      <div className="flex flex-col gap-4">
        {items.map((one) => (
          <Card key={one.version} title={t('version', { version: one.version })}>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap gap-2">
                {one.version === inForce ? <Badge tone="success">{t('in-force')}</Badge> : null}
                {one.version === waiting ? <Badge tone="info">{t('scheduled')}</Badge> : null}
                {one.cancelledAt === null ? null : <Badge tone="neutral">{t('cancelled')}</Badge>}
                {one.worse ? <Badge tone="attention">{t('worse')}</Badge> : null}
              </div>
              <p className="text-sm text-fg-muted">
                {t('published', {
                  when: when(one.publishedAt),
                  who: one.publishedByName ?? t('unknown'),
                })}
              </p>
              <p className="text-sm text-fg-muted">
                {one.cancelledAt === null
                  ? t('starts', { when: when(one.startsAt) })
                  : t('cancelled-at', { when: when(one.cancelledAt) })}
              </p>
            </div>
            <ProgramSummary terms={one} words={words} />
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
        {state === 'ready' && items.length === 0 ? <p>{t('empty')}</p> : null}
        {state === 'ready' && next !== null ? (
          <Button variant="secondary" onClick={() => void load(next)}>
            {t('more')}
          </Button>
        ) : null}
      </div>
    </SidePanel>
  );
}
