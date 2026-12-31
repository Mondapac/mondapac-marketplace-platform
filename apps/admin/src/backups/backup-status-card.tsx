'use client';

import { Badge, Banner, Card, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { useNow, usePoll } from '../security-centre/parts.tsx';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import type { BackupStatus } from './types.ts';

const POLL_MS = 30_000;
/** An answer older than this says nothing about now, also when a poll neither came back nor failed. */
const STALE_MS = 5 * 60_000;
const TONE = {
  silent: 'critical',
  problem: 'critical',
  well: 'success',
} as const satisfies Partial<Record<BackupStatus['state'], BadgeTone>>;

/** What changes when a run ends: then the list below has a new row. */
const ended = ({ running, lastBackupAt, lastDrillAt }: BackupStatus) =>
  [running?.since, lastBackupAt, lastDrillAt].join(' ');

/**
 * How the automatic backups stand, read again every 30 s while the tab is visible. When it cannot be
 * read, the page says so and shows no state: an old "All is well" must never stay.
 */
export function BackupStatusCard({
  initial,
  zone,
  onRunEnded,
}: {
  readonly initial: BackupStatus;
  /** The admin's own time zone, as in the list below. */
  readonly zone: string;
  readonly onRunEnded?: () => void;
}) {
  const t = useTranslations('backups.status');
  const { relativeTime, dateTime } = usePanelFormat();
  const now = useNow();
  const [status, setStatus] = useState(initial);
  const [readAt, setReadAt] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  usePoll(() => {
    void callApi<BackupStatus>('GET', 'security/admin/backups/status').then((answer) => {
      setFailed(!answer.ok);
      if (answer.ok) {
        // A run that only began is no news for the list.
        const began = status.running === null && answer.body.running !== null;
        if (!began && ended(answer.body) !== ended(status)) onRunEnded?.();
        setStatus(answer.body);
        setReadAt(Date.now());
      } else if (answer.failure.status === 401) window.location.assign('/session-ended');
    });
  }, POLL_MS);

  const { state, running, problems } = status;
  const known = !failed && now - readAt < STALE_MS;
  const exact = (at: number) =>
    dateTime(at, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
  const stateText = state === 'off' ? t('off-title') : t(`state.${state}`);
  const when = (iso: string | null) =>
    iso === null ? (
      t('never')
    ) : (
      <time dateTime={iso}>
        {/* The clocks of the server and of this computer may differ a little: never "in 3 seconds". */}
        {relativeTime(new Date(iso), Math.max(now, Date.parse(iso)))}
        <span className="block text-sm font-normal text-fg-muted">{exact(Date.parse(iso))}</span>
      </time>
    );
  const runningNow = running === null ? t('nothing') : t(`kind.${running.kind}`);
  const facts = [
    { id: 'backup', value: when(status.lastBackupAt) },
    { id: 'drill', value: when(status.lastDrillAt) },
    { id: 'running', value: known && state !== 'silent' ? runningNow : t('unknown') },
    { id: 'reported', value: when(status.reportedAt) },
  ] as const;
  return (
    <div className="flex flex-col gap-4">
      {/* Polite and kept mounted: also the way back to "All is well" is read out. */}
      <p className="sr-only" aria-live="polite">
        {t('announce', { state: known ? stateText : t('unknown') })}
      </p>
      {known ? null : (
        <Banner tone="attention">{t('refresh-failed', { time: exact(readAt) })}</Banner>
      )}
      {state === 'off' ? (
        <Banner tone="attention" title={t('off-title')}>
          {t('off')}
        </Banner>
      ) : null}
      {state === 'silent' ? (
        <Banner tone="critical" title={t('silent-title')}>
          {t('silent')}
        </Banner>
      ) : null}
      {state === 'problem' ? (
        <Banner tone="critical" title={t('problem-title')}>
          <ul className="list-disc ps-5">
            {problems.map((code) => (
              <li key={code}>
                {t.has(`problem.${code}`) ? t(`problem.${code}`) : t('problem.other', { code })}
              </li>
            ))}
          </ul>
          <p>{t('problem-help')}</p>
        </Banner>
      ) : null}
      {state === 'off' ? null : (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-fg">{t('label')}</h2>
            <Badge tone={known ? TONE[state] : 'neutral'}>{known ? stateText : t('unknown')}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {facts.map(({ id, value }) => (
              <div key={id} className="min-w-0">
                <dt className="text-sm text-fg-muted">{t(`fact.${id}`)}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}
    </div>
  );
}
