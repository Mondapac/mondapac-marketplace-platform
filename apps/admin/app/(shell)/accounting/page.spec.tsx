// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import AccountingOverviewPage from './page.tsx';

// The accounting Overview page: who may open it, and what it says without a session.

const mocks = vi.hoisted(() => ({ start: vi.fn(), session: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children, activeId }: { readonly children: ReactNode; activeId: string }) => (
    <main data-active={activeId}>{children}</main>
  ),
}));
vi.mock('../../../src/accounting/overview-load.ts', () => ({
  startAccountingOverview: mocks.start,
}));
vi.mock('../../../src/accounting/overview.tsx', () => ({
  AccountingOverview: ({ zone }: { readonly zone: string }) => <pre>{zone}</pre>,
}));

const session = (...permissionKeys: string[]) => ({
  kind: 'ok',
  session: { permissionKeys, timezone: null, marketTimezone: 'Australia/Brisbane' },
});
const open = async () => render(await AccountingOverviewPage());

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('Accounting overview page', () => {
  it.each(['commission-payouts.money-check.view', 'wallet.credit.view'])(
    'opens with %s alone',
    async (key) => {
      mocks.session.mockResolvedValue(session(key));
      await open();
      expect(screen.getByRole('main').dataset.active).toBe('accounting-overview');
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Accounting overview');
      expect(document.querySelector('pre')!.textContent).toBe('Australia/Brisbane');
    },
  );

  it('reads nothing for an admin without a money key', async () => {
    mocks.session.mockResolvedValue(session('catalog.product.view'));
    await open();
    expect(screen.getByText("You don't have access to the accounting overview.")).toBeTruthy();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('keeps its heading when the session cannot be read', async () => {
    mocks.session.mockResolvedValue({ kind: 'unavailable' });
    await open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Accounting overview');
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
