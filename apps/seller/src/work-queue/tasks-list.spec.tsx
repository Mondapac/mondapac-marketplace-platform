// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { tasksBadgeCount } from './tasks-badge.tsx';
import type { WorkQueueAnswer } from './queues.ts';
import { TasksList } from './tasks-list.tsx';

const mocks = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.params,
}));

const NOW = '2026-12-08T02:00:00.000Z';
const hoursAgo = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
const item = (key: string, level: string, count: number, overdue = 0, hours = 1) => ({
  key,
  level,
  status: 'ok',
  count,
  overdue,
  oldestAt: count === 0 ? null : hoursAgo(hours),
});
const answer: WorkQueueAnswer = {
  panel: 'seller',
  generatedAt: NOW,
  queues: [
    item('ordering.awaiting-acceptance', 'critical', 2, 1, 3),
    { key: 'payments.payouts-blocked', level: 'critical', status: 'error' },
    item('ordering.to-ship-today', 'today', 5, 0, 2),
    item('commission-payouts.payout-holds', 'today', 0),
    item('reviews.unanswered', 'review', 3, 0, 30),
  ],
};

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TasksList', () => {
  it('lists the tasks that need the seller, most urgent first, each linked to its page', () => {
    render(wrap(<TasksList answer={answer} initialView="needs-action" />));
    const table = within(screen.getByRole('table', { name: "Today's tasks" }));
    const links = table.getAllByRole('row').slice(1);
    expect(links).toHaveLength(4);
    // A task that could not be read comes first and is not a link.
    expect(links[0]?.textContent).toContain('Payouts paused or not set up');
    expect(links[0]?.textContent).toContain("Couldn't load");
    expect(table.queryByRole('link', { name: 'Payouts paused or not set up' })).toBeNull();
    expect(
      table.getByRole('link', { name: 'Orders waiting for your answer' }).getAttribute('href'),
    ).toBe('/orders?tab=awaiting-acceptance');
    expect(screen.getByRole('button', { name: 'Needs you (4)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All tasks (5)' })).toBeTruthy();
  });

  it('opens a view from the buttons and shows all-clear when nothing needs the seller', () => {
    render(wrap(<TasksList answer={answer} initialView="needs-action" />));
    fireEvent.click(screen.getByRole('button', { name: 'Urgent (2)' }));
    expect(mocks.replace).toHaveBeenCalledWith('/tasks?view=critical');
    cleanup();
    const clear = { ...answer, queues: [item('ordering.to-ship-today', 'today', 0)] };
    render(wrap(<TasksList answer={clear} initialView="needs-action" />));
    expect(screen.getByText('All clear: nothing needs you right now.')).toBeTruthy();
  });
});

describe('tasksBadgeCount', () => {
  it('counts tasks that need the seller; critical for overdue or a failed read', () => {
    expect(tasksBadgeCount(answer)).toEqual({ count: 4, overdue: true });
    const calm = { ...answer, queues: [item('ordering.to-ship-today', 'today', 5)] };
    expect(tasksBadgeCount(calm)).toEqual({ count: 1, overdue: false });
    expect(tasksBadgeCount({ ...calm, queues: [] })).toEqual({ count: 0, overdue: false });
  });
});
