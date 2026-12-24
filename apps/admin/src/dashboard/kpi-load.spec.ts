import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminSession } from '../server/session.ts';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));

import { startAdminKpis } from './kpi-load.ts';

const session = (...permissionKeys: string[]) => ({ permissionKeys }) as unknown as AdminSession;
const TODAY = '2026-12-24';
const asked = (): URL[] =>
  mocks.get.mock.calls.map(([path]) => new URL(String(path), 'http://api.test'));

describe('the KPI read of a page', () => {
  beforeEach(() => {
    mocks.get.mockReset().mockResolvedValue({ kind: 'ok', body: {} });
  });

  it('asks for every section without a list, as the dashboard does', () => {
    void startAdminKpis(session('ordering.order.view'), { id: '30d' }, TODAY);
    expect(mocks.get).toHaveBeenCalledWith('dashboard/admin/kpis?period=30d');
  });

  it('names only the sections the page shows, with the period', () => {
    void startAdminKpis(session('ordering.order.view'), { id: '30d' }, TODAY, [
      'operations',
      'orders-by-status',
    ]);
    const [url] = asked();
    expect(url?.pathname).toBe('/dashboard/admin/kpis');
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      period: '30d',
      sections: 'operations,orders-by-status',
    });
  });

  it('asks for nothing when the page has no section to show', () => {
    expect(startAdminKpis(session('ordering.order.view'), { id: '30d' }, TODAY, [])).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
