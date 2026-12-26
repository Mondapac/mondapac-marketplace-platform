'use client';

import type {
  WorkQueueCardLabels,
  WorkQueueDefinition,
  WorkQueueLevel,
  WorkQueueRow,
  WorkQueueStatus,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { adminQueue, labelKey } from './queues.ts';

/** The panel's definition of a queue key, with its label in the panel's words. */
export function useQueueDefinitions(): (key: string) => WorkQueueDefinition | null {
  const t = useTranslations('work-queue');
  return (key) => {
    const queue = adminQueue(key);
    if (queue === null) return null;
    return {
      label: t(labelKey(key)),
      href: queue.href,
      signal: queue.signal,
      ...(queue.calmBeyondMinutes === undefined
        ? {}
        : { calmBeyondMinutes: queue.calmBeyondMinutes }),
    };
  };
}

/** The words of a row's status ("Overdue · oldest 2d", "Due in 6h", "Incident"). */
export function useStatusText(): (
  status: WorkQueueStatus,
  age: string | null,
  row?: WorkQueueRow,
) => string {
  const t = useTranslations('work-queue.status');
  return (status, age, row) => {
    switch (status.kind) {
      case 'error':
        return t('error');
      case 'incident':
        return t('incident');
      case 'fix':
        return t('fix');
      case 'overdue':
        // The count already says how many are overdue when only some are (Reza): the status
        // then gives the age, in the critical tone.
        if (age === null) return t('overdue');
        // Only some items are past their limit: say how many (the oldest one's lateness is on the page).
        if (!status.all && !status.deadline && row?.state.kind === 'ok') {
          return t('overdue-some', { count: row.state.overdue });
        }
        return t('overdue-by', { age });
      case 'due-in':
        return t('due-in', { age: age ?? '' });
      case 'oldest':
        return t('oldest', { age: age ?? '' });
      case 'waiting':
      case 'clear':
        return '';
    }
  };
}

export function useLevelText(): (level: WorkQueueLevel) => string {
  const t = useTranslations('work-queue.level');
  return (level) => t(level);
}

/** The words of the dashboard's "Needs action" card. */
export function useCardLabels(): WorkQueueCardLabels {
  const t = useTranslations('work-queue');
  const status = useStatusText();
  return {
    title: t('title'),
    level: (level: WorkQueueLevel) => t(`level.${level}`),
    tileQueues: (queues: number) => t('tile.queues', { queues }),
    tileClear: t('tile.clear'),
    tileFailed: t('tile.failed'),
    mostUrgent: t('most-urgent'),
    status: (value: WorkQueueStatus, age: string | null, row: WorkQueueRow) =>
      status(value, age, row),
    more: (queues: number) => t('more', { queues }),
    clear: (queues: number) => t('clear', { count: queues }),
    counted: (time: string) => t('counted', { time }),
    allClear: t('all-clear'),
  };
}
