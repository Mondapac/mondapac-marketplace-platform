'use client';

import {
  ChartCardSkeleton,
  DashboardCard,
  DashboardSlot,
  WorkQueueCard,
  needsAction,
  workQueueRows,
  type DashboardSource,
  type GridLayout,
  type WorkQueueAnswer,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { Widget } from '../dashboard/types.ts';
import { useCardLabels, useQueueDefinitions } from './labels.ts';
import { WORK_QUEUE_PAGE, queueRowHref } from './queues.ts';

const ID = 'dash-needs-action';

function Card({
  widget,
  zone,
}: {
  readonly widget: Widget<WorkQueueAnswer>;
  readonly zone: string;
}) {
  const t = useTranslations('work-queue');
  const td = useTranslations('dashboard');
  const locale = useLocale();
  const labels = useCardLabels();
  const define = useQueueDefinitions();
  if (widget.kind === 'error') {
    return <DashboardCard id={ID} title={labels.title} error={td('error.card')} />;
  }
  // A queue with no list yet links to its own row on the full page, not to nowhere.
  const rows = workQueueRows(widget.value, (key) => {
    const definition = define(key);
    return definition === null || definition.href !== null
      ? definition
      : { ...definition, href: queueRowHref(key) };
  });
  const generated = Date.parse(widget.value.generatedAt);
  return (
    <WorkQueueCard
      id={ID}
      rows={rows}
      labels={labels}
      locale={locale}
      now={Number.isNaN(generated) ? Date.now() : generated}
      zone={zone}
      open={{
        href: WORK_QUEUE_PAGE,
        label: t('open', { count: rows.filter(needsAction).length }),
        shortLabel: t('open-short', { count: rows.filter(needsAction).length }),
      }}
      levelHref={(level) => `${WORK_QUEUE_PAGE}?view=${level}`}
    />
  );
}

/**
 * The dashboard's "Needs action" card (design section 2): its skeleton while the work queue is
 * read, then the card. Absent when the session holds no queue's key or the API shows none.
 */
export function NeedsAction({
  source,
  zone,
  layout,
}: {
  readonly source: DashboardSource<Widget<WorkQueueAnswer> | null> | null;
  /** The IANA zone of the viewer's times (ADR-0005). */
  readonly zone: string;
  /** Places the card in a DashboardGrid; without it the card adds no wrapper. */
  readonly layout?: GridLayout;
}) {
  const t = useTranslations('work-queue');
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
