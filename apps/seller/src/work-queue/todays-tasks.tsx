'use client';

import {
  ChartCardSkeleton,
  DashboardCard,
  DashboardSlot,
  Icon,
  WorkQueueCard,
  needsAction,
  workQueueRows,
  type DashboardSource,
  type GridLayout,
  type WorkQueueCardLabels,
  type WorkQueueDefinition,
  type WorkQueueLevel,
  type WorkQueueRow,
  type WorkQueueStatus,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { Widget } from '../dashboard/types.ts';
import { TASKS_PAGE, labelKey, sellerQueue, type WorkQueueAnswer } from './queues.ts';

const ID = 'dash-tasks';

export function useDefinitions(): (key: string) => WorkQueueDefinition | null {
  const t = useTranslations('tasks');
  return (key) => {
    const queue = sellerQueue(key);
    if (queue === null) return null;
    return { label: t(labelKey(key)), href: queue.href, signal: queue.signal };
  };
}

export function useLabels(): WorkQueueCardLabels {
  const t = useTranslations('tasks');
  const status = (value: WorkQueueStatus, age: string | null, row: WorkQueueRow): string => {
    switch (value.kind) {
      case 'error':
        return t('status.error');
      case 'incident':
        return t('status.incident');
      case 'fix':
        return t('status.fix');
      case 'overdue':
        // The count already says how many are overdue when only some are: the status then
        // gives the age, in the critical tone.
        if (age === null || sellerQueue(row.key)?.showsAge === false) return t('status.overdue');
        if (!value.all && !value.deadline && row.state.kind === 'ok') {
          return t('status.overdue-some', { count: row.state.overdue });
        }
        return t('status.overdue-by', { age });
      case 'due-in':
        return t('status.due-in', { age: age ?? '' });
      case 'oldest':
        return sellerQueue(row.key)?.showsAge === false
          ? ''
          : t('status.oldest', { age: age ?? '' });
      case 'waiting':
      case 'clear':
        return '';
    }
  };
  return {
    title: t('title'),
    level: (level: WorkQueueLevel) => t(`level.${level}`),
    tileQueues: (tasks: number) => t('tile.queues', { tasks }),
    tileClear: t('tile.clear'),
    tileFailed: t('tile.failed'),
    mostUrgent: t('most-urgent'),
    status,
    more: (tasks: number) => t('more', { tasks }),
    clear: (tasks: number) => t('clear', { count: tasks }),
    counted: (time: string) => t('counted', { time }),
    allClear: t('all-clear'),
  };
}

function Card({
  widget,
  zone,
}: {
  readonly widget: Widget<WorkQueueAnswer>;
  readonly zone: string | null;
}) {
  const t = useTranslations('tasks');
  const td = useTranslations('dashboard');
  const locale = useLocale();
  const labels = useLabels();
  const define = useDefinitions();
  if (widget.kind === 'error') {
    return <DashboardCard id={ID} title={labels.title} error={td('error.card')} />;
  }
  const generated = Date.parse(widget.value.generatedAt);
  const rows = workQueueRows(widget.value, define);
  const waiting = rows.filter(needsAction).length;
  if (waiting === 0) {
    // One short row, not a card of zeros; the dashboard's layout reads the attribute.
    return (
      <section
        aria-labelledby={ID}
        data-tasks-clear=""
        className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-4 py-3"
      >
        <span className="text-success-fg">
          <Icon name="check" />
        </span>
        <h2 id={ID} className="text-base font-semibold text-fg">
          {labels.title}
        </h2>
        <p className="text-sm text-fg-secondary">{labels.allClear}</p>
      </section>
    );
  }
  return (
    <WorkQueueCard
      id={ID}
      rows={rows}
      labels={labels}
      locale={locale}
      now={Number.isNaN(generated) ? Date.now() : generated}
      zone={zone}
      open={{
        href: TASKS_PAGE,
        label: t('open', { count: waiting }),
        shortLabel: t('open-short', { count: waiting }),
      }}
      levelHref={(level) => `${TASKS_PAGE}?view=${level}`}
    />
  );
}

/**
 * The seller dashboard's "Today's tasks" card (design section 3): the store's own work, most
 * urgent first, each task linked to the page where it is done. Its skeleton while the tasks are
 * read; one short row when nothing waits; absent when the member holds no task's key or the API shows none the panel knows.
 */
export function TodaysTasks({
  source,
  zone,
  layout,
}: {
  readonly source: DashboardSource<Widget<WorkQueueAnswer> | null> | null;
  /** The IANA zone of the counted time (ADR-0005). */
  readonly zone: string | null;
  /** Places the card in a DashboardGrid (span, phone order). */
  readonly layout?: GridLayout;
}) {
  const t = useTranslations('tasks');
  const tr = useTranslations();
  if (source === null) return null;
  return (
    <DashboardSlot
      source={source}
      {...(layout === undefined ? {} : { layout })}
      fallback={
        <ChartCardSkeleton
          id={ID}
          title={t('title')}
          height={160}
          slowLabel={tr('route.slow')}
          stalledLabel={tr('dashboard.error.card')}
        />
      }
    >
      {(widget) => (widget === null ? null : <Card widget={widget} zone={zone} />)}
    </DashboardSlot>
  );
}
