// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import IntegrityPage from './page.tsx';

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn(), view: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(createTranslator({ locale: 'en-AU', messages, namespace: namespace as never })),
}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../../../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children, activeId }: { children: ReactNode; activeId: string }) => (
    <main data-active={activeId}>{children}</main>
  ),
}));
vi.mock('../../../../src/audit-integrity/integrity-view.tsx', () => ({
  IntegrityView: (props: unknown) => {
    mocks.view(props);
    return <div>integrity-view</div>;
  },
}));

const as = (...permissionKeys: string[]) =>
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: {
      accountId: 'a',
      permissionKeys,
      timezone: 'Pacific/Auckland',
      marketTimezone: 'Australia/Brisbane',
      csrfToken: 'c',
    },
  });
const open = async (params: Record<string, string | string[]> = {}) =>
  render(await IntegrityPage({ searchParams: Promise.resolve(params) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve(
      path === 'settings/admin/list-paging'
        ? { kind: 'ok', body: { listPaging: 'pages' } }
        : { kind: 'ok', body: { state: 'never' } },
    ),
  );
});
afterEach(cleanup);

describe('the Integrity page', () => {
  it('reads nothing without the permission', async () => {
    as('security.audit-log.view', 'security.centre.view');
    await open();
    expect(screen.getByText(/security\.audit-integrity\.view/)).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it('hands over the state, the address and the paging of the Market', async () => {
    as('security.audit-integrity.view');
    const { container } = await open({ check: 'x', twice: ['a', 'b'] });
    expect(container.querySelector('[data-active="integrity"]')).not.toBeNull();
    expect(mocks.view.mock.calls[0]?.[0]).toMatchObject({
      status: { state: 'never' },
      search: 'check=x',
      paging: 'pages',
      marketId: 'AU',
    });
  });

  it('opens also when the state cannot be read', async () => {
    as('security.audit-integrity.view');
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await open();
    expect(mocks.view.mock.calls[0]?.[0]).toMatchObject({ status: null, paging: 'prev-next' });
  });
});
