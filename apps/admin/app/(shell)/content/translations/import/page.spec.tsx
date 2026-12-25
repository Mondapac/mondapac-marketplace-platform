// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../messages/en.json';
import type { AdminSession } from '../../../../../src/server/session.ts';
import TranslatorFilePage from './page.tsx';

const mocks = vi.hoisted(() => ({ session: vi.fn(), get: vi.fn(), cookie: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(
      createTranslator({
        locale: 'en-AU',
        messages,
        ...(namespace === undefined ? {} : { namespace }),
      } as never),
    ),
}));
vi.mock('../../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({
    children,
    activeId,
  }: {
    readonly children: ReactNode;
    readonly activeId: string;
  }) => <div data-active={activeId}>{children}</div>,
}));
vi.mock('../../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../../src/content/content-no-access.tsx', () => ({
  ContentNoAccess: () => <p>no access</p>,
}));
vi.mock('next/headers', () => ({ cookies: () => Promise.resolve({ get: mocks.cookie }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../../../../../src/translations/file/upload-file.tsx', () => ({
  UploadTranslatorFile: ({ language }: { readonly language: { readonly code: string } }) => (
    <p data-testid="upload">{language.code}</p>
  ),
}));

const session = (keys: readonly string[]): { kind: 'ok'; session: AdminSession } =>
  ({ kind: 'ok', session: { permissionKeys: keys, csrfToken: 'tok' } }) as never;
const EDIT = 'languages.translation.edit';
const languages = (...codes: string[]) => ({
  kind: 'ok',
  body: { languages: codes.map((code) => ({ code })) },
});
const open = async (query: Record<string, string> = {}) =>
  render(await TranslatorFilePage({ searchParams: Promise.resolve(query) }));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('Upload a translator file page', () => {
  it('opens for the language of the address, else the last one used, else the first', async () => {
    mocks.session.mockResolvedValue(session([EDIT]));
    mocks.get.mockResolvedValue(languages('fa', 'ar', 'ko'));
    mocks.cookie.mockReturnValue({ value: 'ar' });
    await open({ language: 'ko' });
    expect(screen.getByTestId('upload').textContent).toBe('ko');
    cleanup();
    await open({ language: 'xx' });
    expect(screen.getByTestId('upload').textContent).toBe('ar');
    cleanup();
    mocks.cookie.mockReturnValue(undefined);
    await open();
    expect(screen.getByTestId('upload').textContent).toBe('fa');
  });

  it('is closed without the edit key', async () => {
    mocks.session.mockResolvedValue(session(['languages.translation.approve']));
    await open();
    expect(screen.getByText('no access')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('goes back to Translations when the Market has no language, and offers a retry on a fault', async () => {
    mocks.session.mockResolvedValue(session([EDIT]));
    mocks.get.mockResolvedValue(languages());
    await expect(open()).rejects.toThrow('redirect /content/translations');
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await open();
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});
