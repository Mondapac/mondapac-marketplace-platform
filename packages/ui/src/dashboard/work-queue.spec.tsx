// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkQueueCard, type WorkQueueCardLabels } from './work-queue-card.tsx';
import {
  byUrgency,
  shortAge,
  summarizeWorkQueue,
  workQueueRows,
  workQueueStatus,
  workQueueTone,
  type WorkQueueDefinition,
  type WorkQueueItem,
  type WorkQueueRow,
} from './work-queue.ts';

afterEach(cleanup);

const NOW = Date.parse('2026-11-22T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const DEFINITIONS: Record<string, WorkQueueDefinition> = {
  'catalog.claims': {
    label: 'Halal listings without a valid certificate',
    href: null,
    signal: 'incident',
  },
  'disputes.due': { label: 'Disputes · reply due in 24h', href: '/disputes', signal: 'deadline' },
  'ordering.late': {
    label: 'Orders past their delivery promise',
    href: '/shipments',
    signal: 'age',
  },
  'payments.blocked': { label: 'Payouts paused', href: '/payouts', signal: 'fix' },
};
const define = (key: string) =>
  DEFINITIONS[key] ??
  (key.startsWith('q.') ? { label: key, href: `/${key}`, signal: 'age' as const } : null);

const ok = (
  key: string,
  level: string,
  count: number,
  overdue = 0,
  oldestAt: string | null = null,
  limitMinutes?: number,
): WorkQueueItem => ({
  key,
  level,
  status: 'ok',
  count,
  overdue,
  oldestAt,
  ...(limitMinutes === undefined ? {} : { limitMinutes }),
  countedAt: ago(0),
});
const rowsOf = (queues: WorkQueueItem[]) =>
  workQueueRows({ panel: 'admin', generatedAt: ago(0), queues }, define);

describe('workQueueRows', () => {
  it('keeps the known queues in order and leaves out unknown keys and bad levels', () => {
    const rows = rowsOf([
      ok('ordering.late', 'critical', 2),
      ok('nobody.knows', 'today', 3),
      ok('q.a', 'urgent', 1),
      ok('q.b', 'review', 1),
    ]);
    expect(rows.map((row) => row.key)).toEqual(['ordering.late', 'q.b']);
    expect(rows[0]?.label).toBe('Orders past their delivery promise');
  });

  it('shows a failed or malformed count as an error, never as 0', () => {
    const rows = rowsOf([
      { key: 'q.a', level: 'today', status: 'error' },
      { key: 'q.b', level: 'today', status: 'ok' },
      { ...ok('q.c', 'today', 2, 3) },
      { ...ok('q.d', 'today', -1) },
    ]);
    expect(rows.map((row) => row.state.kind)).toEqual(['error', 'error', 'error', 'error']);
  });
});

describe('ordering and grouping', () => {
  it('puts errors first, then the most overdue, then the oldest, then the most items', () => {
    const rows = rowsOf([
      ok('q.a', 'today', 9, 0, ago(60)),
      ok('q.b', 'today', 2, 1, ago(10)),
      { key: 'q.c', level: 'today', status: 'error' },
      ok('q.d', 'today', 1, 0, ago(600)),
      ok('q.e', 'today', 5, 0, ago(60)),
    ]);
    expect(byUrgency(rows).map((row) => row.key)).toEqual(['q.c', 'q.b', 'q.d', 'q.a', 'q.e']);
  });

  it('summarizes a tile per level and lists the six most urgent queues, a failed one first', () => {
    const rows = rowsOf([
      ok('ordering.late', 'critical', 3, 3, ago(5)),
      ok('disputes.due', 'critical', 0),
      ...[1, 2, 3, 4, 5, 6].map((n) => ok(`q.t${n}`, 'today', n, 0, ago(n))),
      ok('q.r1', 'review', 2, 0, ago(100)),
      { key: 'q.r2', level: 'review', status: 'error' },
    ]);
    const summary = summarizeWorkQueue(rows);
    expect(summary.tiles).toEqual([
      { level: 'critical', items: 3, queues: 1, failed: false, overdue: 3 },
      { level: 'today', items: 21, queues: 6, failed: false, overdue: 0 },
      { level: 'review', items: 2, queues: 2, failed: true, overdue: 0 },
    ]);
    expect(summary.urgent.map((row) => row.key)).toEqual([
      'q.r2',
      'ordering.late',
      'q.t6',
      'q.t5',
      'q.t4',
      'q.t3',
    ]);
    expect(summary.more).toBe(3);
    expect(summary.clear).toBe(1);
    expect(summary.open).toBe(9);
  });
});

describe('status', () => {
  const one = (item: WorkQueueItem): WorkQueueRow => rowsOf([item])[0] as WorkQueueRow;

  it('says how each kind of queue stands', () => {
    expect(workQueueStatus(one(ok('catalog.claims', 'critical', 2, 2, ago(5))), NOW)).toEqual({
      kind: 'incident',
    });
    expect(workQueueStatus(one(ok('disputes.due', 'critical', 1, 0, ago(-360))), NOW)).toEqual({
      kind: 'due-in',
      minutes: 360,
    });
    expect(workQueueStatus(one(ok('disputes.due', 'critical', 1, 1, ago(30))), NOW)).toEqual({
      kind: 'overdue',
      minutes: 30,
      all: true,
      deadline: true,
    });
    // A deadline that is not known is not "overdue" unless the API counts overdue items.
    expect(workQueueStatus(one(ok('disputes.due', 'critical', 2, 0, null)), NOW)).toEqual({
      kind: 'waiting',
    });
    expect(workQueueStatus(one(ok('disputes.due', 'critical', 2, 1, null)), NOW)).toEqual({
      kind: 'overdue',
      minutes: null,
      all: false,
      deadline: true,
    });
    // Past the limit, not the age: 8 days old with a 48 hour limit is overdue by 6 days.
    expect(workQueueStatus(one(ok('q.a', 'today', 3, 1, ago(8 * 1440), 48 * 60)), NOW)).toEqual({
      kind: 'overdue',
      minutes: 6 * 1440,
      all: false,
      deadline: false,
    });
    // Without a limit from the API the age is all there is.
    expect(workQueueStatus(one(ok('q.a', 'today', 3, 1, ago(120))), NOW)).toEqual({
      kind: 'overdue',
      minutes: 120,
      all: false,
      deadline: false,
    });
    // An item dated after the count (clock skew) is 0 minutes old, never negative.
    expect(workQueueStatus(one(ok('q.a', 'today', 3, 0, ago(-5))), NOW)).toEqual({
      kind: 'oldest',
      minutes: 0,
    });
    expect(workQueueStatus(one(ok('q.a', 'today', 3, 0, ago(120))), NOW)).toEqual({
      kind: 'oldest',
      minutes: 120,
    });
    expect(workQueueStatus(one(ok('q.a', 'today', 3, 0, null)), NOW)).toEqual({ kind: 'waiting' });
    expect(workQueueStatus(one(ok('q.a', 'today', 0)), NOW)).toEqual({ kind: 'clear' });
    expect(workQueueStatus(one(ok('payments.blocked', 'critical', 1, 0, ago(9))), NOW)).toEqual({
      kind: 'fix',
    });
  });

  it('stays neutral while a scheduled date is further ahead than the queue calls near', () => {
    const row = (minutes: number): WorkQueueRow => ({
      ...one(ok('disputes.due', 'review', 1, 0, ago(-minutes))),
      calmBeyondMinutes: 48 * 60,
    });
    const status = (minutes: number) => workQueueStatus(row(minutes), NOW);
    expect(status(5 * 24 * 60)).toEqual({ kind: 'due-in', minutes: 5 * 24 * 60, calm: true });
    expect(workQueueTone(status(5 * 24 * 60))).toBe('neutral');
    expect(workQueueTone(status(48 * 60))).toBe('attention');
    expect(workQueueTone(status(-10))).toBe('critical');
  });

  it('gives a neutral tone to a queue in its normal state', () => {
    expect(workQueueTone({ kind: 'oldest', minutes: 5 })).toBe('neutral');
    expect(workQueueTone({ kind: 'due-in', minutes: 5 })).toBe('attention');
    expect(workQueueTone({ kind: 'overdue', minutes: 5, all: true, deadline: false })).toBe(
      'critical',
    );
    expect(workQueueTone({ kind: 'error' })).toBe('critical');
  });

  it('writes short ages in the locale', () => {
    expect(shortAge(0, 'en-AU')).toBe('1m');
    expect(shortAge(45, 'en-AU')).toBe('45m');
    expect(shortAge(180, 'en-AU')).toBe('3h');
    // No Latin "h" in Persian or Japanese, and a Malay day that does not read as an hour.
    expect(shortAge(180, 'fa-AU')).toMatch(/^\u2067?3 ساعت\u2069?$/u);
    expect(shortAge(180, 'ja-AU')).toBe('3 時間');
    expect(shortAge(6 * 1440, 'ms-AU')).toBe('6 hari');
    expect(shortAge(47 * 60, 'en-AU')).toBe('47h');
    expect(shortAge(3 * 24 * 60, 'en-AU')).toBe('3d');
  });
});

const labels: WorkQueueCardLabels = {
  title: 'Needs action',
  level: (level) => ({ critical: 'Critical', today: 'Today', review: 'Review' })[level],
  tileQueues: (queues) => `items · ${queues} queues`,
  tileClear: '0 items · all clear',
  tileFailed: "Some couldn't load",
  mostUrgent: 'Most urgent',
  status: (status, age) =>
    status.kind === 'error'
      ? "Couldn't load"
      : status.kind === 'incident'
        ? 'Incident'
        : status.kind === 'overdue'
          ? `Overdue by ${age}`
          : status.kind === 'due-in'
            ? `Due in ${age}`
            : status.kind === 'oldest'
              ? `Oldest ${age}`
              : '',
  more: (queues) => `+${queues} more queues`,
  clear: (queues) => `${queues} queues are all clear`,
  counted: (time) => `Counted ${time}`,
  allClear: 'All clear: nothing needs action.',
};

function card(rows: WorkQueueRow[], extra: Partial<Parameters<typeof WorkQueueCard>[0]> = {}) {
  return render(
    <WorkQueueCard
      id="needs-action"
      rows={rows}
      labels={labels}
      locale="en-AU"
      now={NOW}
      zone="Australia/Brisbane"
      open={{
        href: '/work-queue',
        label: 'Open work queue (4 queues)',
        shortLabel: 'Open all (4)',
      }}
      levelHref={(level) => `/work-queue?view=${level}`}
      {...extra}
    />,
  );
}

describe('WorkQueueCard', () => {
  it('shows a tile per level that links to its view, red only for critical', () => {
    card(
      rowsOf([
        ok('catalog.claims', 'critical', 2, 2, ago(5)),
        ok('ordering.late', 'critical', 11, 4, ago(2 * 24 * 60)),
        ok('q.t1', 'today', 4, 2, ago(3 * 24 * 60)),
        ok('q.r1', 'review', 0),
      ]),
    );
    const region = within(screen.getByRole('region', { name: 'Needs action' }));
    const critical = region.getByRole('link', { name: /Critical/ });
    expect(critical.getAttribute('href')).toBe('/work-queue?view=critical');
    expect(critical.textContent).toBe('Critical13items · 2 queues');
    expect(critical.className).toContain('bg-critical-bg');
    const today = region.getByRole('link', { name: /Today/ });
    expect(today.className).toContain('bg-attention-bg');
    expect(today.className).not.toContain('critical');
    // An empty tile is green and not a link.
    const review = region.getByText('Review').parentElement as HTMLElement;
    expect(review.tagName).toBe('DIV');
    expect(review.className).toContain('bg-success-bg');
    expect(review.textContent).toContain('0 items · all clear');
    expect(region.getByRole('link', { name: 'Open work queue (4 queues)' })).toBeTruthy();
    // 12:00 UTC on the server is 10 pm for a viewer in Brisbane.
    expect(region.getByText(/^Counted 10:00\spm$/)).toBeTruthy();
  });

  it('lists each queue with its count and status in words, linked to its list', () => {
    card(
      rowsOf([
        ok('catalog.claims', 'critical', 2, 2, ago(5)),
        ok('disputes.due', 'critical', 2, 0, ago(-360)),
        ok('ordering.late', 'critical', 11, 4, ago(2 * 24 * 60), 60),
      ]),
    );
    const region = within(screen.getByRole('region', { name: 'Needs action' }));
    expect(region.getByText('Halal listings without a valid certificate').tagName).toBe('SPAN');
    expect(region.getByText('Incident')).toBeTruthy();
    expect(region.getByText('Due in 6h')).toBeTruthy();
    const late = region.getByRole('link', { name: 'Orders past their delivery promise' });
    expect(late.getAttribute('href')).toBe('/shipments');
    const row = late.closest('li') as HTMLElement;
    expect(row.textContent).toContain('11');
    // 2 days old with a 1 hour limit: overdue by 47h (two days minus the hour).
    expect(row.textContent).toContain('Overdue by 47h');
  });

  it("says Couldn't load for a failed queue first, and does not link it", () => {
    card(
      rowsOf([
        ok('ordering.late', 'critical', 1, 1, ago(5)),
        { key: 'disputes.due', level: 'critical', status: 'error' },
      ]),
    );
    const failed = screen.getByText('Disputes · reply due in 24h').closest('li') as HTMLElement;
    expect(failed.textContent).toContain("Couldn't load");
    expect(failed.querySelector('a')).toBeNull();
    expect(failed.parentElement?.firstElementChild).toBe(failed);
  });

  it('shows at most six queues and links "+N more queues" to the full page', () => {
    card(rowsOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ok(`q.t${n}`, 'today', n, 0, ago(n)))));
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    const more = screen.getByRole('link', { name: '+4 more queues' });
    expect(more.getAttribute('href')).toBe('/work-queue');
  });

  it('shows four queues on a phone and counts the hidden ones in "more"', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    try {
      card(rowsOf([1, 2, 3, 4, 5, 6, 7].map((n) => ok(`q.t${n}`, 'today', n, 0, ago(n)))));
      expect(screen.getAllByRole('listitem')).toHaveLength(4);
      expect(screen.getByRole('link', { name: '+3 more queues' })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('has no toggles, and sums up the empty queues', () => {
    card(
      rowsOf([ok('ordering.late', 'critical', 1), ok('q.a', 'today', 0), ok('q.b', 'review', 0)]),
    );
    expect(screen.getByText('2 queues are all clear')).toBeTruthy();
    expect(document.querySelector('details, summary, button')).toBeNull();
  });

  it('says All clear when nothing needs action, with three green tiles', () => {
    card(rowsOf([ok('q.a', 'today', 0), ok('q.b', 'review', 0)]));
    expect(screen.getByText('All clear: nothing needs action.')).toBeTruthy();
    expect(screen.getAllByText('0 items · all clear')).toHaveLength(3);
    expect(screen.queryByText('Most urgent')).toBeNull();
    // Said once: the footer does not repeat it as "2 queues are all clear".
    expect(screen.queryByText('2 queues are all clear')).toBeNull();
  });
});
