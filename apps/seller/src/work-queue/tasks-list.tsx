'use client';

import {
  Badge,
  EmptyState,
  byUrgency,
  needsAction,
  shortAge,
  workQueueRows,
  workQueueStatus,
  workQueueTone,
  type BadgeTone,
  type WorkQueueLevel,
  type WorkQueueRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDefinitions, useLabels } from './todays-tasks.tsx';
import { TASKS_VIEWS as VIEWS, isTasksView, type TasksView } from './tasks-view.ts';
import type { WorkQueueAnswer } from './queues.ts';
import { numberFormat } from '@mondapac/ui/format';

const inView = (row: WorkQueueRow, view: TasksView): boolean =>
  view === 'all' ? true : view === 'needs-action' ? needsAction(row) : row.level === view;

/**
 * The seller's Today's tasks page: the store's own tasks, one row each (at most eight), most
 * urgent first, in a plain list with views by level. It is not a super list: it never passes
 * 50 rows (design 7 Dec 2026). Each row opens the page where the task is done.
 */
export function TasksList({
  answer,
  initialView,
}: {
  readonly answer: WorkQueueAnswer;
  readonly initialView: TasksView;
}) {
  const t = useTranslations('tasks.page');
  const locale = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get('view');
  const view = isTasksView(asked) ? asked : initialView;
  const labels = useLabels();
  const define = useDefinitions();
  const generated = Date.parse(answer.generatedAt);
  const now = Number.isNaN(generated) ? Date.now() : generated;
  const rows = byUrgency(workQueueRows(answer, define));
  const count = (candidate: TasksView) => rows.filter((row) => inView(row, candidate)).length;
  const shown = rows.filter((row) => inView(row, view));
  const number = numberFormat(locale);
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t('views')} className="flex flex-wrap gap-2">
        {VIEWS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === view}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus ${id === view ? 'border-link bg-info-bg text-info-fg' : 'border-line bg-surface text-fg'}`}
            onClick={() => router.replace(id === 'needs-action' ? '/tasks' : `/tasks?view=${id}`)}
          >
            {`${t(`view.${id}`)} (${number.format(count(id))})`}
          </button>
        ))}
      </nav>
      {shown.length === 0 ? (
        <EmptyState
          size="compact"
          icon="check"
          title={rows.some(needsAction) || view !== 'needs-action' ? t('no-match') : t('empty')}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{labels.title}</caption>
            <thead className="hidden text-start text-fg-secondary md:table-header-group">
              <tr>
                <th scope="col" className="py-2 text-start font-medium">
                  {t('col.task')}
                </th>
                <th scope="col" className="py-2 text-end font-medium">
                  {t('col.items')}
                </th>
                <th scope="col" className="py-2 ps-4 text-start font-medium">
                  {t('col.status')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((row) => {
                const status = workQueueStatus(row, now);
                const minutes = 'minutes' in status ? status.minutes : null;
                const text = labels.status(
                  status,
                  minutes === null ? null : shortAge(minutes, locale),
                  row,
                );
                const raw = workQueueTone(status);
                const tone: BadgeTone =
                  raw === 'neutral'
                    ? 'neutral'
                    : row.level === 'critical'
                      ? 'critical'
                      : 'attention';
                const level: WorkQueueLevel = row.level;
                return (
                  <tr key={row.key} data-level={level} className="min-h-12">
                    <td className="py-3 pe-3 align-middle">
                      {row.state.kind === 'error' || row.href === null ? (
                        <span className="font-medium wrap-anywhere">{row.label}</span>
                      ) : (
                        <a
                          href={row.href}
                          className="font-medium text-link wrap-anywhere underline focus-visible:outline-2 focus-visible:outline-focus"
                        >
                          {row.label}
                        </a>
                      )}
                      <span className="block text-xs text-fg-muted">{labels.level(level)}</span>
                    </td>
                    <td className="py-3 text-end align-middle font-semibold tabular-nums">
                      {row.state.kind === 'ok' ? number.format(row.state.count) : ''}
                    </td>
                    <td className="py-3 ps-4 align-middle">
                      {text === '' ? (
                        <span className="text-fg-muted">{needsAction(row) ? '' : t('clear')}</span>
                      ) : (
                        <Badge tone={tone}>{text}</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
