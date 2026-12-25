'use client';

import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '../form/badge.tsx';
import { Icon } from '../icon/icon.tsx';
import { WIDE_QUERY, useMediaQuery } from '../list/use-desktop.ts';
import { DashboardCard } from './dashboard.tsx';
import {
  summarizeWorkQueue,
  shortAge,
  workQueueStatus,
  workQueueTone,
  type WorkQueueLevel,
  type WorkQueueRow,
  type WorkQueueStatus,
  type WorkQueueTile,
} from './work-queue.ts';
import { dateFormat, formatNumber } from '../format/index.ts';

/** The words of the card; the panel owns them (English, LTR) and the card only places them. */
export interface WorkQueueCardLabels {
  readonly title: string;
  /** The tile's name: "Critical", "Today", "Review" (seller: "Urgent", "Today", "When you have time"). */
  readonly level: (level: WorkQueueLevel) => string;
  /** The small line of a tile with work: "items · 2 queues". */
  readonly tileQueues: (queues: number) => string;
  /** The small line of an empty tile: "0 items · all clear". */
  readonly tileClear: string;
  /** The small line of a tile with a queue that could not be read. */
  readonly tileFailed: string;
  /** "Most urgent". */
  readonly mostUrgent: string;
  /** The status words of a row; `age` is already short ("3h"). */
  readonly status: (status: WorkQueueStatus, age: string | null, row: WorkQueueRow) => string;
  /** "+4 more queues" (links to the full page when there is one). */
  readonly more: (queues: number) => string;
  /** "19 queues are all clear". */
  readonly clear: (queues: number) => string;
  /** "Counted 18:16". */
  readonly counted: (time: string) => string;
  /** Nothing anywhere needs action. */
  readonly allClear: string;
}

export interface WorkQueueCardProps {
  readonly id: string;
  readonly rows: readonly WorkQueueRow[];
  readonly labels: WorkQueueCardLabels;
  readonly locale: string;
  /** The instant the ages are measured from (the answer's `generatedAt`, or now). */
  readonly now: number;
  /** The IANA zone of the counted time: this card is also rendered on a server in UTC. */
  readonly zone: string | null;
  /** "Open work queue (5 queues)": the full page; the "+N more" line links there too. */
  readonly open?: {
    readonly href: string;
    readonly label: string;
    /** The same link on a phone, short enough for the title to stay on its row. */
    readonly shortLabel: string;
  };
  /** The full page opened on one level (the tiles); without it the tiles do not link. */
  readonly levelHref?: (level: WorkQueueLevel) => string;
}

/** How many urgent queues a phone shows (a wider screen shows six). */
const PHONE_ROWS = 4;

/** Red only for the critical level, amber for overdue today work, neutral for review (Jafar). */
function tileTone(tile: WorkQueueTile): BadgeTone | 'success' {
  if (tile.queues === 0) return 'success';
  if (tile.level === 'critical') return 'critical';
  if (tile.level === 'today' && (tile.overdue > 0 || tile.failed)) return 'attention';
  return 'neutral';
}

const TILE: Record<BadgeTone, string> = {
  critical: 'border-critical-border bg-critical-bg text-critical-fg',
  attention: 'border-attention-border bg-attention-bg text-attention-fg',
  success: 'border-success-bg bg-success-bg text-success-fg',
  info: 'border-line bg-surface text-fg',
  neutral: 'border-line bg-surface text-fg',
};

function Tile({
  tile,
  labels,
  locale,
  href,
}: {
  readonly tile: WorkQueueTile;
  readonly labels: WorkQueueCardLabels;
  readonly locale: string;
  readonly href: string | undefined;
}) {
  const tone = tileTone(tile);
  const small =
    tile.queues === 0
      ? labels.tileClear
      : tile.failed
        ? labels.tileFailed
        : labels.tileQueues(tile.queues);
  const body = (
    <>
      <span className="text-xs font-semibold uppercase tracking-wide rtl:tracking-normal">
        {labels.level(tile.level)}
      </span>
      <span className="flex items-center gap-1 text-2xl font-semibold tabular-nums">
        {tile.queues === 0 ? (
          <Icon name="check" />
        ) : tile.failed && tile.items === 0 ? (
          '-'
        ) : (
          formatNumber(tile.items, locale)
        )}
      </span>
      <span className="text-xs">{small}</span>
    </>
  );
  const className = `flex min-h-12 min-w-0 flex-col gap-0.5 rounded-lg border p-3 focus-visible:outline-2 focus-visible:outline-focus ${TILE[tone]}`;
  return href === undefined || tile.queues === 0 ? (
    <div className={className}>{body}</div>
  ) : (
    <a className={`${className} hover:underline`} href={href}>
      {body}
    </a>
  );
}

function Row({
  row,
  labels,
  locale,
  now,
}: {
  readonly row: WorkQueueRow;
  readonly labels: WorkQueueCardLabels;
  readonly locale: string;
  readonly now: number;
}) {
  const status = workQueueStatus(row, now);
  const minutes = 'minutes' in status ? status.minutes : null;
  const age = minutes === null ? null : shortAge(minutes, locale);
  const text = labels.status(status, age, row);
  const raw = workQueueTone(status);
  // Red is the critical level's colour alone; elsewhere a problem is amber.
  const tone: BadgeTone =
    raw === 'neutral' ? 'neutral' : row.level === 'critical' ? 'critical' : 'attention';
  // A queue that could not be read is not a link to a count it does not have.
  const href = row.state.kind === 'error' ? null : row.href;
  const name =
    href === null ? (
      <span className="min-w-0 break-words font-medium">{row.label}</span>
    ) : (
      <a className="min-w-0 break-words font-medium text-link underline" href={href}>
        {row.label}
      </a>
    );
  return (
    <li className="col-span-full grid min-h-12 grid-cols-subgrid items-center py-2">
      {name}
      <span className="text-end rtl:text-start font-semibold tabular-nums">
        {row.state.kind === 'ok' ? formatNumber(row.state.count, locale) : ''}
      </span>
      <span className="min-w-24">{text === '' ? null : <Badge tone={tone}>{text}</Badge>}</span>
    </li>
  );
}

function Line({ children }: { readonly children: ReactNode }) {
  return <p className="flex items-center gap-2 text-sm text-fg-muted">{children}</p>;
}

/**
 * The work queue of a dashboard ("Needs action", the seller's "Today's tasks"; design option B):
 * one tile per level with its items and queues, then the six most urgent queues (four on a
 * phone) in a fixed grid. No toggles: the card keeps one height. A queue that could not be read
 * says so and is never 0.
 */
export function WorkQueueCard({
  id,
  rows,
  labels,
  locale,
  now,
  zone,
  open,
  levelHref,
}: WorkQueueCardProps) {
  const wide = useMediaQuery(WIDE_QUERY);
  const summary = summarizeWorkQueue(rows);
  const shown = wide ? summary.urgent : summary.urgent.slice(0, PHONE_ROWS);
  const more = summary.more + (summary.urgent.length - shown.length);
  const time = dateFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...(zone === null ? {} : { timeZone: zone }),
  }).format(now);
  return (
    <DashboardCard
      id={id}
      title={labels.title}
      {...(open === undefined
        ? {}
        : {
            headerRight: (
              <a
                className="inline-flex min-h-11 items-center whitespace-nowrap text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus lg:min-h-0"
                href={open.href}
                aria-label={open.label}
              >
                <span aria-hidden="true" className="sm:hidden">
                  {open.shortLabel}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  {open.label}
                </span>
              </a>
            ),
          })}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          {summary.tiles.map((tile) => (
            <Tile
              key={tile.level}
              tile={tile}
              labels={labels}
              locale={locale}
              href={levelHref?.(tile.level)}
            />
          ))}
        </div>
        {summary.open === 0 ? (
          <Line>
            <span className="text-success-fg">
              <Icon name="check" />
            </span>
            {labels.allClear}
          </Line>
        ) : (
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide rtl:tracking-normal text-fg-secondary">
              {labels.mostUrgent}
            </h3>
            {/* The rows share the columns of the list, so the numbers stand under each other. */}
            <ul className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 divide-y divide-line">
              {shown.map((row) => (
                <Row key={row.key} row={row} labels={labels} locale={locale} now={now} />
              ))}
            </ul>
            {more === 0 ? null : open === undefined ? (
              <Line>{labels.more(more)}</Line>
            ) : (
              <a
                className="inline-flex min-h-12 items-center text-sm font-medium text-link underline"
                href={open.href}
              >
                {labels.more(more)}
              </a>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          {summary.clear === 0 || summary.open === 0 ? (
            <span />
          ) : (
            <Line>
              <span className="text-success-fg">
                <Icon name="check" />
              </span>
              {labels.clear(summary.clear)}
            </Line>
          )}
          <span className="text-xs text-fg-muted" suppressHydrationWarning>
            {labels.counted(time)}
          </span>
        </div>
      </div>
    </DashboardCard>
  );
}
