'use client';

import {
  Badge,
  byUrgency,
  ChartCardSkeleton,
  DashboardCard,
  DashboardSlot,
  needsAction,
  shortAge,
  WORK_QUEUE_LEVELS,
  workQueueRows,
  workQueueStatus,
  workQueueTone,
  type WorkQueueAnswer,
  type WorkQueueRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { RetryError } from '../dashboard/retry-error.tsx';
import { useQueueDefinitions, useStatusText } from '../work-queue/labels.ts';
import { queueRowHref } from '../work-queue/queues.ts';
import { isMoneyQueue, type OverviewSources } from './types.ts';

const ID = 'accounting-needs-you';

function Row({ row, now }: { readonly row: WorkQueueRow; readonly now: number }) {
  const t = useTranslations('accounting');
  const locale = useLocale();
  const statusText = useStatusText();
  const status = workQueueStatus(row, now);
  const minutes = 'minutes' in status ? status.minutes : null;
  const text = statusText(status, minutes === null ? null : shortAge(minutes, locale), row);
  const raw = workQueueTone(status);
  // Red is the critical level's colour alone; elsewhere a problem is amber.
  const tone = raw === 'neutral' ? raw : row.level === 'critical' ? 'critical' : 'attention';
  const { state } = row;
  return (
    <li className="flex flex-col items-start gap-1 py-3 sm:min-h-12 sm:flex-row sm:items-center sm:gap-4 sm:py-2">
      <span className="min-w-0 flex-1 break-words font-medium">
        {state.kind === 'ok' ? t(`needs-you.queue.${row.key}`, { count: state.count }) : row.label}
      </span>
      {text === '' ? null : <Badge tone={tone}>{text}</Badge>}
      {state.kind === 'error' ? (
        // Keeps the badge in its column.
        <span aria-hidden className="hidden sm:block sm:w-48" />
      ) : (
        <a
          className="inline-flex min-h-11 items-center font-medium text-link underline sm:w-48 sm:justify-end lg:min-h-0"
          href={row.href ?? queueRowHref(row.key)}
        >
          {t(`needs-you.open.${row.key}`)}
        </a>
      )}
    </li>
  );
}

function Rows({ answer }: { readonly answer: WorkQueueAnswer }) {
  const t = useTranslations('accounting');
  const define = useQueueDefinitions();
  const known = workQueueRows(answer, (key) => (isMoneyQueue(key) ? define(key) : null));
  const rows = WORK_QUEUE_LEVELS.flatMap((level) =>
    byUrgency(known.filter((row) => row.level === level && needsAction(row))),
  );
  const generated = Date.parse(answer.generatedAt);
  const now = Number.isNaN(generated) ? Date.now() : generated;
  if (rows.length === 0) return <p className="text-fg-muted">{t('needs-you.none')}</p>;
  return (
    <ul className="divide-y divide-line">
      {rows.map((row) => (
        <Row key={row.key} row={row} now={now} />
      ))}
    </ul>
  );
}

/**
 * The money queues of the work queue with work in them, each as a sentence with its age or deadline
 * and a link to its list, the most urgent first. A queue that could not be read keeps its row.
 */
export function NeedsYou({ source }: { readonly source: OverviewSources['queues'] }) {
  const t = useTranslations('accounting');
  const tr = useTranslations();
  if (source === null) return null;
  const title = t('needs-you.title');
  return (
    <DashboardSlot
      source={source}
      fallback={
        <ChartCardSkeleton
          id={ID}
          title={title}
          height={160}
          slowLabel={tr('route.slow')}
          stalledLabel={t('needs-you.failed')}
        />
      }
    >
      {(widget) =>
        widget === null ? null : (
          <DashboardCard id={ID} title={title}>
            {widget.kind === 'error' ? (
              <RetryError message={t('needs-you.failed')} />
            ) : (
              <Rows answer={widget.value} />
            )}
          </DashboardCard>
        )
      }
    </DashboardSlot>
  );
}
