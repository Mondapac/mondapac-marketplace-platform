// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'NZ' }) }));
vi.mock('../../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../content-no-access.tsx', () => ({
  ContentNoAccess: () => <h1>No access to content</h1>,
}));
vi.mock('./menus-list.tsx', () => ({
  MenusList: (props: object) => <p data-testid="list">{JSON.stringify(props)}</p>,
}));
vi.mock('./menu-editor.tsx', () => ({
  MenuEditor: (props: object) => <p data-testid="editor">{JSON.stringify(props)}</p>,
}));
vi.mock('./shown-on.tsx', () => ({
  ShownOn: (props: object) => <p data-testid="shown-on">{JSON.stringify(props)}</p>,
}));

import { MenusRoute } from './menus-route.tsx';
import { LIST, answerOf, uuid, viewOf } from '../../../test/mega-menus-data.ts';

const READ = 'storefront.mega-menu.read';
const signIn = (...permissionKeys: string[]) =>
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: { permissionKeys, timezone: 'Australia/Perth', csrfToken: 'csrf-9' },
  });
const propsOf = (id: string) =>
  JSON.parse(screen.getByTestId(id).textContent) as Record<string, unknown>;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the mega menu routes', () => {
  it('shows the no-access page without the read key, and reads nothing', async () => {
    signIn('storefront.mega-menu.edit', 'storefront.footer.read');
    render(await MenusRoute({}));
    expect(screen.getByRole('heading', { name: 'No access to content' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads the list and turns the controls on by the keys held', async () => {
    signIn(READ, 'storefront.mega-menu.edit');
    mocks.get.mockResolvedValue({ kind: 'ok', body: LIST });
    render(await MenusRoute({}));
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/mega-menus');
    expect(propsOf('list')).toMatchObject({
      gates: { canEdit: true, canPublish: false, canUpload: false },
      csrfToken: 'csrf-9',
      zone: 'Australia/Perth',
    });
  });

  it("reads one menu, with the Market of the panel's host for its pictures", async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'ok', body: viewOf() });
    render(await MenusRoute({ menuId: uuid(300) }));
    expect(mocks.get).toHaveBeenCalledWith(`storefront/admin/mega-menus/${uuid(300)}`);
    expect(propsOf('editor')).toMatchObject({ marketId: 'NZ' });
  });

  it('reads the pages of a menu, and offers the lists the admin may read', async () => {
    signIn(READ, 'storefront.mega-menu.publish', 'sellers.seller.view');
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({ kind: 'ok', body: answerOf(path) ?? viewOf() }),
    );
    render(await MenusRoute({ menuId: uuid(301), tab: 'shown-on' }));
    expect(mocks.get.mock.calls.map(([path]) => path as string)).toEqual([
      `storefront/admin/mega-menus/${uuid(301)}`,
      'storefront/admin/mega-menu-settings',
      `storefront/admin/mega-menu-settings/pages?menuId=${uuid(301)}`,
    ]);
    expect(propsOf('shown-on')).toMatchObject({
      canPublish: true,
      access: { pages: false, sellers: true, brands: false },
      pages: { version: 9 },
    });
  });

  it('shows no pages of an unknown menu', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'not-found' });
    await expect(MenusRoute({ menuId: uuid(1), tab: 'shown-on' })).rejects.toThrow('not-found');
  });

  it('keeps an id of the address one part of the path', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'not-found' });
    await expect(MenusRoute({ menuId: '../footer' })).rejects.toThrow('not-found');
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/mega-menus/..%2Ffooter');
  });

  it('sends an ended session away and offers another try after a failure', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(MenusRoute({})).rejects.toThrow('redirect:/session-ended');
    mocks.get.mockResolvedValue({ kind: 'failed' });
    render(await MenusRoute({}));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
