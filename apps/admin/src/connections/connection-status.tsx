'use client';

import { Badge, type BadgeProps } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useInstant } from '../shared/panel-zone.tsx';
import type { Connection } from './types.ts';

type Status =
  | 'not-set'
  | 'unreadable'
  | 'not-offered'
  | 'not-confirmed'
  | 'not-checked'
  | 'working'
  | 'refused';

const TONES: Readonly<Record<Status, BadgeProps['tone']>> = {
  'not-set': 'neutral',
  unreadable: 'critical',
  'not-offered': 'neutral',
  'not-confirmed': 'attention',
  'not-checked': 'neutral',
  working: 'success',
  refused: 'critical',
};

/** No answer says nothing about the key, so it reads as not checked, never as refused. */
export function connectionStatus({ source, reason, check, accountConfirmed }: Connection): Status {
  if (source === 'none') {
    if (reason === 'not-offered') return reason;
    // While the server still loads the key, nothing is known about it yet.
    if (reason === 'starting') return 'not-checked';
    return reason === 'unreadable' ? 'unreadable' : 'not-set';
  }
  if (check?.outcome !== 'refused' && accountConfirmed === false) return 'not-confirmed';
  return check === null || check.outcome === 'no-answer' ? 'not-checked' : check.outcome;
}

/** The status of a connection, with where its key comes from when that is the server. */
export function ConnectionStatus({ connection }: { readonly connection: Connection }) {
  const t = useTranslations('connections');
  const status = connectionStatus(connection);
  return (
    <span className="inline-flex flex-wrap gap-2 max-lg:justify-end">
      <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>
      {connection.source === 'server' ? <Badge tone="neutral">{t('from-server')}</Badge> : null}
    </span>
  );
}

/** When the key in use was last tested and what the service said. */
export function useLastCheck(): (connection: Connection, name: string) => string {
  const t = useTranslations('connections');
  const instant = useInstant();
  return ({ check, tested }, name) =>
    check === null
      ? t(tested ? 'check.never' : 'check.no-test')
      : t(`check.${check.outcome}`, { at: instant(check.checkedAt), service: name });
}
