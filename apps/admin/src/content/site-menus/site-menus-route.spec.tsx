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
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../content-no-access.tsx', () => ({
  ContentNoAccess: () => <h1>No access to content</h1>,
}));
vi.mock('./site-menus-list.tsx', () => ({
  SiteMenusList: (props: object) => <p data-testid="list">{JSON.stringify(props)}</p>,
}));
vi.mock('./left-menu-editor.tsx', () => ({
  LeftMenuEditor: (props: object) => <p data-testid="editor">{JSON.stringify(props)}</p>,
}));
vi.mock('./browse-menu-editor.tsx', () => ({
  BrowseMenuEditor: (props: object) => <p data-testid="browse">{JSON.stringify(props)}</p>,
}));

import { LIST, browseViewOf, viewOf } from '../../../test/site-menus-data.ts';
import { SiteMenusRoute } from './site-menus-route.tsx';

const READ = 'storefront.page.read';
const signIn = (...permissionKeys: string[]) =>
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: { permissionKeys, timezone: 'Australia/Perth', csrfToken: 'csrf-9' },
  });
const propsOf = (id: string) =>
  JSON.parse(screen.getByTestId(id).textContent) as Record<string, unknown>;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the site menu routes', () => {
  it('shows the no-access page without the read key, and reads nothing', async () => {
    signIn('storefront.navigation.edit', 'storefront.mega-menu.read');
    render(await SiteMenusRoute({}));
    expect(screen.getByRole('heading', { name: 'No access to content' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads the list, and links to Mega menus only for who may open it', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'ok', body: LIST });
    render(await SiteMenusRoute({}));
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/site-menus');
    expect(propsOf('list')).toMatchObject({ zone: 'Australia/Perth', megaMenusLink: false });
  });

  it('reads the left menu and turns the controls on by the keys held', async () => {
    signIn(READ, 'storefront.navigation.edit', 'storefront.mega-menu.read');
    mocks.get.mockResolvedValue({ kind: 'ok', body: viewOf() });
    render(await SiteMenusRoute({ menu: 'left' }));
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/site-menus/left');
    expect(propsOf('editor')).toMatchObject({
      gates: { canEdit: true, canPublish: false },
      csrfToken: 'csrf-9',
      megaMenusLink: true,
    });
  });

  it('reads the Browse menu into its own editor', async () => {
    signIn(READ, 'storefront.navigation.approve');
    mocks.get.mockResolvedValue({ kind: 'ok', body: browseViewOf() });
    render(await SiteMenusRoute({ menu: 'browse' }));
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/site-menus/browse');
    expect(screen.queryByTestId('editor')).toBeNull();
    expect(propsOf('browse')).toMatchObject({
      gates: { canEdit: false, canPublish: true },
      megaMenusLink: false,
    });
  });

  it('sends a signed-out read to the session page', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(SiteMenusRoute({ menu: 'left' })).rejects.toThrow('redirect:/session-ended');
  });

  it('says the menu could not be read', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    render(await SiteMenusRoute({ menu: 'left' }));
    expect(screen.getByRole('heading', { name: 'Left menu' })).toBeTruthy();
    expect(screen.queryByTestId('editor')).toBeNull();
  });
});
