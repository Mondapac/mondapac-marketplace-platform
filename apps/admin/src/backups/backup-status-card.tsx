'use client';

import { Badge, Banner, Card, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { useNow, usePoll } from '../security-centre/parts.tsx';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import type { BackupStatus } from './types.ts';

const POLL_MS = 30_000;
const TONE = {
  off: 'neutral',
  silent: 'critical',
  problem: 'critical',
  well: 'success',
} as const satisfies Record<BackupStatus['state'], BadgeTone>;

/** How the automatic backups stand, read again every 30 s while the tab is visible. */
export function BackupStatusCard({ initial }: { readonly initial: BackupStatus }) {
  const t = useTranslations('backups.status');
  const { relativeTime, dateTime } = usePanelFormat();
  const now = useNow();
  const [status, setStatus] = useState(initial);
  usePoll(() => {
    void callApi<BackupStatus>('GET', 'security/admin/backups/status').then((answer) => {
      if (answer.ok) setStatus(answer.body);
      else if (answer.failure.status === 401) window.location.assign('/session-ended');
    });
  }, POLL_MS);

  if (status.state === 'off') {
    return (
      <Banner tone="info" title={t('off-title')}>
        {t('off')}
      </Banner>
    );
  }
  const { running, problems } = status;
  const when = (iso: string | null) =>
    iso === null ? (
      t('never')
    ) : (
      <time
        dateTime={iso}
        title={dateTime(Date.parse(iso), { dateStyle: 'full', timeStyle: 'long' })}
      >
        {/* The clocks of the server and of this computer may differ a little: never "in 3 seconds". */}
        {relativeTime(new Date(iso), Math.max(now, Date.parse(iso)))}
      </time>
    );
  const facts = [
    { id: 'backup', value: when(status.lastBackupAt) },
    { id: 'drill', value: when(status.lastDrillAt) },
    { id: 'running', value: running === null ? t('nothing') : t(`kind.${running.kind}`) },
    { id: 'reported', value: when(status.reportedAt) },
  ] as const;
  return (
    <div className="flex flex-col gap-4">
      {status.state === 'silent' ? (
        <Banner tone="critical" title={t('silent-title')}>
          {t('silent')}
        </Banner>
      ) : null}
      {status.state === 'problem' ? (
        <Banner tone="critical" title={t('problem-title')}>
          <ul className="list-disc ps-5">
            {problems.map((code) => (
              <li key={code}>
                {t.has(`problem.${code}`) ? t(`problem.${code}`) : t('problem.other', { code })}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      <Card>
        <div className="flex items-center gap-2">
          <span className="text-sm text-fg-muted">{t('label')}</span>
          <Badge tone={TONE[status.state]}>{t(`state.${status.state}`)}</Badge>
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
    </div>
  );
}
