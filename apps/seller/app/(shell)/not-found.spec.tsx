// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: 'route.not-found') =>
    Promise.resolve(createTranslator({ locale: 'en-AU', messages, namespace })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../src/server/seller-shell.tsx', () => ({
  SellerShell: ({ children }: { readonly children: ReactNode }) => (
    <>
      <nav />
      <main>{children}</main>
    </>
  ),
}));

import MissingPage from './[...missing]/page.tsx';
import OutsidePage from '../not-found.tsx';
import NotFoundPage from './not-found.tsx';

afterEach(cleanup);

it('says that a page is not there inside the panel, with its menu and a way back', async () => {
  mocks.session.mockResolvedValue({ kind: 'ok', session: {} });
  render(await NotFoundPage());
  expect(screen.getByRole('navigation')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/');
});

it('answers an address no page has with that page', async () => {
  await expect(MissingPage()).rejects.toThrow('not-found');
});

it('still says it when the session cannot be read', async () => {
  mocks.session.mockResolvedValue({ kind: 'unavailable' });
  render(await NotFoundPage());
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
});

it('says it without a menu for an address outside the pages, and reads no session', async () => {
  mocks.session.mockReset();
  render(await OutsidePage());
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(mocks.session).not.toHaveBeenCalled();
});
