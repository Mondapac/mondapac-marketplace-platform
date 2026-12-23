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
vi.mock('./sliders-list.tsx', () => ({
  SlidersList: (props: object) => <p data-testid="list">{JSON.stringify(props)}</p>,
}));
vi.mock('./slider-editor.tsx', () => ({
  SliderEditor: (props: object) => <p data-testid="editor">{JSON.stringify(props)}</p>,
}));

import { SlidersRoute } from './sliders-route.tsx';
import { LIST, uuid, viewOf } from '../../../test/sliders-data.ts';

const READ = 'storefront.slide.read';
const signIn = (...permissionKeys: string[]) =>
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: { permissionKeys, timezone: 'Australia/Perth', csrfToken: 'csrf-9' },
  });
const propsOf = (id: string) =>
  JSON.parse(screen.getByTestId(id).textContent) as Record<string, unknown>;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the slider routes', () => {
  it('shows the no-access page without the read key, and reads nothing', async () => {
    signIn('storefront.slide.edit', 'storefront.footer.read');
    render(await SlidersRoute({}));
    expect(screen.getByRole('heading', { name: 'No access to content' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads the list and turns the controls on by the keys held', async () => {
    signIn(READ, 'storefront.slide.edit', 'catalog.brand.read');
    mocks.get.mockResolvedValue({ kind: 'ok', body: LIST });
    render(await SlidersRoute({}));
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/sliders');
    expect(propsOf('list')).toMatchObject({
      gates: {
        canEdit: true,
        canPause: false,
        canPublish: false,
        canPickStores: false,
        canPickBrands: true,
      },
      csrfToken: 'csrf-9',
      zone: 'Australia/Perth',
    });
  });

  it("reads one slider, with the Market of the panel's host for its pictures", async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'ok', body: viewOf() });
    render(await SlidersRoute({ sliderId: uuid(700) }));
    expect(mocks.get).toHaveBeenCalledWith(`storefront/admin/sliders/${uuid(700)}`);
    expect(propsOf('editor')).toMatchObject({ marketId: 'NZ' });
  });

  it('keeps an id of the address one part of the path', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'not-found' });
    await expect(SlidersRoute({ sliderId: '../footer' })).rejects.toThrow('not-found');
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/sliders/..%2Ffooter');
  });

  it('sends an ended session away and offers another try after a failure', async () => {
    signIn(READ);
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(SlidersRoute({})).rejects.toThrow('redirect:/session-ended');
    mocks.get.mockResolvedValue({ kind: 'failed' });
    render(await SlidersRoute({}));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
