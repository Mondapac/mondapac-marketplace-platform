'use client';

import { LoadError } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ComponentProps } from 'react';
import { BackupRunsList } from './backup-runs-list.tsx';
import { BackupStatusCard } from './backup-status-card.tsx';
import type { BackupStatus } from './types.ts';

/** The state above the log of the runs. The list is read again when a run ends, not with every poll:
 *  that would take away what somebody ticked. `status` is null when it could not be read. */
export function BackupsView({
  status,
  ...list
}: { readonly status: BackupStatus | null } & Omit<
  ComponentProps<typeof BackupRunsList>,
  'refreshKey'
>) {
  const t = useTranslations('backups');
  const tl = useTranslations('load');
  const [runsEnded, setRunsEnded] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      {status === null ? (
        <LoadError className="" message={t('status.unavailable')} retryLabel={tl('retry')} />
      ) : (
        <BackupStatusCard
          initial={status}
          zone={list.zone}
          onRunEnded={() => setRunsEnded((n) => n + 1)}
        />
      )}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold text-fg">{t('runs.title')}</h2>
        <BackupRunsList {...list} refreshKey={runsEnded} />
      </section>
    </div>
  );
}
