// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BackupsView } from './backups-view.tsx';
import { BackupStatusCard } from './backup-status-card.tsx';
import type { BackupRun, BackupStatus } from './types.ts';

const call = vi.mocked(callApi);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const WELL: BackupStatus = {
  state: 'well',
  problems: [],
  databaseName: 'mondapac-20261231',
  reportedAt: ago(2),
  running: null,
  lastBackupAt: ago(180),
  lastDrillAt: null,
};
const RUN: BackupRun = {
  id: '01890a5d-ac96-774b-bcce-b302099a8001',
  kind: 'backup',
  outcome: 'done',
  asked: false,
  databaseName: 'mondapac-20261231',
  startedAt: '2026-12-30T16:00:00.000Z',
  finishedAt: '2026-12-30T16:00:40.000Z',
  backupName: 'base_000000010000000000000004',
  bytes: 39_400_000,
  lastChangeAt: null,
  failedStep: null,
};
const RUNS: readonly BackupRun[] = [
  RUN,
  {
    ...RUN,
    id: '01890a5d-ac96-774b-bcce-b302099a8002',
    kind: 'drill',
    outcome: 'failed',
    asked: true,
    bytes: null,
    failedStep: 'check',
  },
];

const intl = (children: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {children}
    </NextIntlClientProvider>,
  );
const status = (over: Partial<BackupStatus>) =>
  intl(<BackupStatusCard initial={{ ...WELL, ...over }} zone="Australia/Brisbane" />);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: path.endsWith('backups/status')
        ? WELL
        : /^security\/admin\/backups(\?|$)/.test(path)
          ? { items: RUNS, total: 2, page: 1, pageSize: 25, paging: 'pages', hasNext: false }
          : { items: [], canShare: false },
    } as never),
  );
});
afterEach(cleanup);

describe('the state of the backups', () => {
  it('says that they are off, and nothing else', () => {
    status({ state: 'off', reportedAt: null, databaseName: null, lastBackupAt: null });
    expect(screen.getByText('Automatic backups are off')).toBeTruthy();
    expect(screen.queryByText('Last successful backup')).toBeNull();
  });

  it('names the last backup and a test that was never made', () => {
    status({});
    expect(screen.getByText('All is well')).toBeTruthy();
    expect(screen.getByText('3 hours ago')).toBeTruthy();
    expect(screen.getByText('Not yet')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes "All is well" away when it cannot be read any more, and gives it back', async () => {
    vi.useFakeTimers();
    try {
      status({});
      call.mockResolvedValueOnce({ ok: false, failure: { status: 503 } } as never);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.queryByText('All is well')).toBeNull();
      expect(screen.getByText(/^Couldn't refresh\. Showing the state as of /)).toBeTruthy();
      call.mockResolvedValueOnce({ ok: true, status: 200, body: WELL } as never);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.getByText('All is well')).toBeTruthy();
      expect(screen.queryByText(/^Couldn't refresh/)).toBeNull();
      // An answer that never comes: neither good nor bad news.
      call.mockReturnValue(new Promise(() => undefined));
      await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
      expect(screen.queryByText('All is well')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says every time in the zone of the admin, not of the server', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-31T16:30:00Z') });
    try {
      status({ lastBackupAt: '2026-12-30T16:00:00Z' });
      expect(screen.getByText('31 Dec 2026, 2:00 am')).toBeTruthy();
      call.mockResolvedValueOnce({ ok: false, failure: { status: 503 } } as never);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(
        screen.getByText("Couldn't refresh. Showing the state as of 1 Jan 2027, 2:30 am."),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not call the last known facts well when the reports stopped', () => {
    status({ state: 'silent', reportedAt: ago(60) });
    expect(screen.getByText('The backups have stopped reporting')).toBeTruthy();
    expect(screen.queryByText('Nothing')).toBeNull();
    expect(screen.getByText('Not known')).toBeTruthy();
    expect(screen.queryByText('All is well')).toBeNull();
  });

  it('puts every problem in words, also one this version does not know', () => {
    status({ state: 'problem', problems: ['restore-drill-failed', 'something-new'] });
    expect(screen.getByText(/^The last restore test failed\./)).toBeTruthy();
    expect(screen.getByText('Another problem: something-new.')).toBeTruthy();
  });

  it('has words for every problem and step the server can report', () => {
    const { status, runs } = messages.backups;
    const plan = readFileSync('../../scripts/backup/plan.mjs', 'utf8');
    const codes = [...plan.matchAll(/found\.push\('([a-z-]+)'\)/g)].map(([, code]) => code!);
    expect(codes.length).toBeGreaterThan(8);
    expect(codes.filter((code) => !(code in status.problem))).toEqual([]);
    const server = readFileSync('../../scripts/backup/backup.mjs', 'utf8');
    const steps = [...server.matchAll(/\bstep = '([a-z-]+)'/g)].map(([, step]) => step!);
    expect(steps.length).toBeGreaterThan(3);
    expect(steps.filter((step) => !(step in runs.step))).toEqual([]);
  });
});

describe('the runs of the backups', () => {
  it('lists them with result, size and who started them', async () => {
    intl(
      <BackupsView
        status={{ ...WELL, running: { kind: 'backup', since: ago(1) } }}
        zone="Australia/Brisbane"
        paging="pages"
        accountId="acc"
        marketId="AU"
        csrfToken="csrf-1"
      />,
    );
    const backup = within(await screen.findByRole('row', { name: /Full backup, 31 Dec/ }));
    expect(backup.getByText('39.4 MB')).toBeTruthy();
    expect(backup.getByText('Schedule')).toBeTruthy();
    const drill = within(screen.getByRole('row', { name: /Restore test, 31 Dec/ }));
    expect(drill.getByText('Failed')).toBeTruthy();
    expect(drill.getByText('While checking the restored database')).toBeTruthy();
    expect(drill.getByText('A person')).toBeTruthy();
    // The tab comes back to the front: the state is read again. The running backup has ended meanwhile.
    const asked = () => call.mock.calls.filter(([, path]) => /backups\?/.test(path)).length;
    const before = asked();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(asked()).toBe(before + 1));
  });
});
