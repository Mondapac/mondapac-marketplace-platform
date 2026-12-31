'use client';

import { LoadError, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { useListAddress } from '../activity-log/use-list-address.ts';
import { START_WHEN } from '../activity-log/address.ts';
import { INTEGRITY_ADDRESS } from './address.ts';
import { CheckNow } from './check-now.tsx';
import { CheckPanel } from './check-panel.tsx';
import { ChecksList, type ChecksListProps } from './checks-list.tsx';
import { StatusCards } from './status-cards.tsx';
import { RUN_PERMISSION, type IntegrityStatus } from './types.ts';
import { useIntegrityStatus } from './use-integrity-status.ts';

type ListProps = Omit<ChecksListProps, 'start' | 'refreshKey' | 'onOpen' | 'onQuery'>;

export interface IntegrityViewProps extends ListProps {
  /** Null when it could not be read. */
  readonly status: IntegrityStatus | null;
  /** The query string the page was opened with. */
  readonly search: string;
  readonly permissionKeys: readonly string[];
}

/**
 * Audit Logs › Integrity: how the audit log stands, above the checks, and one check beside them. The
 * list is read again when a check ends, not with every poll: that would take away what was ticked.
 */
export function IntegrityView({ status, search, permissionKeys, ...list }: IntegrityViewProps) {
  const t = useTranslations('audit-integrity');
  const tl = useTranslations('load');
  const { start, turn, entry, region, onQuery, onOpen, onClose, onShow } = useListAddress(
    search,
    INTEGRITY_ADDRESS,
  );
  const [checksEnded, setChecksEnded] = useState(0);
  const onCheckEnded = useCallback(() => setChecksEnded((n) => n + 1), []);
  const onProblems = useCallback(() => onShow('problems', { when: START_WHEN }), [onShow]);
  return (
    <div className="flex flex-col gap-6">
      {status === null ? (
        <>
          <PageHeader title={t('title')} />
          <LoadError className="" message={t('status.unavailable')} retryLabel={tl('retry')} />
        </>
      ) : (
        <Status
          initial={status}
          canSeeAlerts={permissionKeys.includes('security.centre.view')}
          canRun={permissionKeys.includes(RUN_PERMISSION)}
          zone={list.zone}
          csrfToken={list.csrfToken}
          onCheckEnded={onCheckEnded}
          onOpen={onOpen}
          onProblems={onProblems}
        />
      )}
      <section
        ref={region}
        tabIndex={-1}
        aria-labelledby="integrity-checks"
        className="flex flex-col gap-2 outline-none"
      >
        <h2 id="integrity-checks" className="text-lg font-semibold text-fg">
          {t('list.title')}
        </h2>
        <ChecksList
          key={turn}
          {...list}
          start={start}
          refreshKey={checksEnded}
          onOpen={onOpen}
          onQuery={onQuery}
        />
      </section>
      <CheckPanel
        checkId={entry}
        zone={list.zone}
        permissionKeys={permissionKeys}
        onClose={onClose}
      />
    </div>
  );
}

function Status({
  initial,
  canSeeAlerts,
  canRun,
  zone,
  csrfToken,
  onCheckEnded,
  onOpen,
  onProblems,
}: {
  readonly initial: IntegrityStatus;
  readonly canSeeAlerts: boolean;
  readonly canRun: boolean;
  readonly zone: string;
  readonly csrfToken: string;
  readonly onCheckEnded: () => void;
  readonly onOpen: (checkId: string) => void;
  readonly onProblems: () => void;
}) {
  const t = useTranslations('audit-integrity');
  const { status, known, now, readAt, refresh } = useIntegrityStatus(initial, onCheckEnded);
  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          canRun ? (
            <CheckNow
              status={status}
              known={known}
              now={now}
              zone={zone}
              csrfToken={csrfToken}
              onAsked={refresh}
            />
          ) : undefined
        }
      />
      <StatusCards
        status={status}
        known={known}
        now={now}
        readAt={readAt}
        canSeeAlerts={canSeeAlerts}
        zone={zone}
        onOpen={onOpen}
        onProblems={onProblems}
      />
    </>
  );
}
