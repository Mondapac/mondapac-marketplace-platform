// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import ActivityPage from './page.tsx';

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
vi.mock('../../../../src/activity-log/activity-view.tsx', () => ({
  ActivityView: (props: unknown) => {
    mocks.view(props);
    return <div>activity-view</div>;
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
const person = (accountId: string, displayName: string | null) => ({
  type: 'account',
  accountId,
  displayName,
  email: `${accountId}@example.test`,
});
const open = async (params: Record<string, string | string[]> = {}) =>
  render(await ActivityPage({ searchParams: Promise.resolve(params) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation((path: string) => {
    if (path === 'settings/admin/list-paging')
      return Promise.resolve({ kind: 'ok', body: { listPaging: 'pages' } });
    if (path === 'identity/admin/team')
      return Promise.resolve({
        kind: 'ok',
        body: { items: [person('p1', 'Sara'), { type: 'invitation' }], next: 'p1' },
      });
    return Promise.resolve({ kind: 'ok', body: { items: [person('p2', null)], next: null } });
  });
});
afterEach(cleanup);

describe('the Activity page', () => {
  it('reads nothing without the permission', async () => {
    as('security.centre.view', 'identity.admin-account.view');
    await open();
    expect(screen.getByText(/security\.audit-log\.view/)).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it('hands over the address, the paging of the Market and the whole team', async () => {
    as('security.audit-log.view', 'identity.admin-account.view', 'sellers.seller.view');
    await open({ view: 'money', entry: 'x', twice: ['a', 'b'] });
    expect(mocks.view.mock.calls[0]?.[0]).toMatchObject({
      search: 'view=money&entry=x',
      paging: 'pages',
      zone: 'Pacific/Auckland',
      canPickSellers: true,
      people: [
        { id: 'p1', name: 'Sara' },
        { id: 'p2', name: 'p2@example.test' },
      ],
    });
  });

  it('opens without the team or the paging setting', async () => {
    as('security.audit-log.view', 'identity.admin-account.view');
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await open();
    expect(mocks.view.mock.calls[0]?.[0]).toMatchObject({
      paging: 'prev-next',
      canPickSellers: false,
      people: [],
    });
  });

  it('does not ask for the team without its permission', async () => {
    as('security.audit-log.view');
    await open();
    expect(mocks.get.mock.calls).toEqual([['settings/admin/list-paging']]);
  });
});
