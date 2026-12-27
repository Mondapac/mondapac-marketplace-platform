// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import { taxSelectionOf } from '../../../../src/analytics/tax/address.ts';
import { readTaxReport } from '../../../../src/analytics/tax/load.ts';
import type { AdminSession } from '../../../../src/server/session.ts';
import AnalyticsTaxPage, { generateMetadata } from './page.tsx';

// The Tax page on the server: who may open it, and what each address reads.

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/headers', () => ({ headers: () => new Promise(() => undefined) }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ activeId, children }: { activeId: string; children: ReactNode }) => (
    <main data-active={activeId}>{children}</main>
  ),
}));

const open = async (permissionKeys: string[]) => {
  const session = {
    permissionKeys,
    timezone: null,
    marketTimezone: 'Australia/Brisbane',
    csrfToken: 'c',
    accountId: 'a',
  } as unknown as AdminSession;
  mocks.session.mockResolvedValue({ kind: 'ok', session });
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {await AnalyticsTaxPage({ searchParams: Promise.resolve({}) })}
    </NextIntlClientProvider>,
  );
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('shows its cards by name while the report is read, and is named after its section', async () => {
  mocks.get.mockReturnValue(new Promise(() => undefined));
  await open(['reporting.tax-report.view']);
  expect(screen.getByRole('main').dataset.active).toBe('analytics-tax');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tax');
  expect(await generateMetadata()).toEqual({ title: 'Analytics / Tax' });
});

it('is closed without its own key, whatever else the session holds', async () => {
  await open(['reporting.tax-report-sellers.view', 'commission-payouts.settlement.view']);
  expect(screen.getByText(messages.analytics['no-access'])).toBeTruthy();
  expect(mocks.get).not.toHaveBeenCalled();
});

it('reads the period of the address, and the one of the Tax settings without a known one', async () => {
  mocks.get.mockResolvedValue({ kind: 'ok', body: {} });
  const read = (params: Record<string, string>) =>
    readTaxReport(taxSelectionOf(params), '2026-12-27');
  await read({});
  await read({ period: '7d' });
  await read({ period: 'last-quarter' });
  await read({ period: 'custom', from: '2026-11-01', to: '2026-11-30' });
  expect(mocks.get.mock.calls.map(([path]) => path as string)).toEqual([
    'reporting/admin/tax-report',
    'reporting/admin/tax-report',
    'reporting/admin/tax-report?period=last-quarter',
    'reporting/admin/tax-report?period=custom&from=2026-11-01&to=2026-11-30',
  ]);
});

it('refuses a bad range itself, and tells a refusal from a failure', async () => {
  expect(
    await readTaxReport({ id: 'custom', from: '2026-12-01', to: '2026-11-01' }, '2026-12-27'),
  ).toEqual({ kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] });
  expect(mocks.get).not.toHaveBeenCalled();
  mocks.get.mockResolvedValueOnce({ kind: 'forbidden' });
  expect(await readTaxReport(null, '2026-12-27')).toEqual({ kind: 'denied' });
  mocks.get.mockResolvedValueOnce({ kind: 'unavailable' });
  expect(await readTaxReport(null, '2026-12-27')).toEqual({ kind: 'error' });
  mocks.get.mockResolvedValueOnce({ kind: 'signed-out' });
  await expect(readTaxReport(null, '2026-12-27')).rejects.toThrow('redirect:/session-ended');
});
