// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { AdminSession } from '../../../../src/server/session.ts';
import FooterPage from './page.tsx';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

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
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../../../src/content/content-no-access.tsx', () => ({
  ContentNoAccess: () => <h1>No access to content</h1>,
}));
vi.mock('../../../../src/content/footer/footer-editor.tsx', () => ({
  FooterEditor: (props: {
    readonly canEdit: boolean;
    readonly canPublish: boolean;
    readonly csrfToken: string;
  }) => (
    <p
      data-testid="editor"
      data-edit={String(props.canEdit)}
      data-publish={String(props.canPublish)}
      data-csrf={props.csrfToken}
    />
  ),
}));

const READ = 'storefront.footer.read';
const EDIT = 'storefront.footer.edit';
const PUBLISH = 'storefront.footer.publish';
const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'UTC',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'csrf-9',
});
const signIn = (keys: string[]) =>
  mocks.session.mockResolvedValue({ kind: 'ok', session: session(keys) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ kind: 'ok', body: { version: 1, published: null } });
});
afterEach(cleanup);

describe('the footer route', () => {
  it('shows the no-access page without the footer read key, and reads nothing', async () => {
    signIn([EDIT, PUBLISH, 'storefront.page.read']);
    render(await FooterPage());
    expect(screen.getByRole('heading', { name: 'No access to content' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads the footer and turns the controls on by the keys held', async () => {
    signIn([READ]);
    render(await FooterPage());
    expect(mocks.get).toHaveBeenCalledWith('storefront/admin/footer');
    expect(screen.getByTestId('editor').getAttribute('data-edit')).toBe('false');
    expect(screen.getByTestId('editor').getAttribute('data-publish')).toBe('false');
    expect(screen.getByTestId('editor').getAttribute('data-csrf')).toBe('csrf-9');
    cleanup();
    signIn([READ, EDIT, PUBLISH]);
    render(await FooterPage());
    expect(screen.getByTestId('editor').getAttribute('data-edit')).toBe('true');
    expect(screen.getByTestId('editor').getAttribute('data-publish')).toBe('true');
  });

  it('sends a signed-out visitor to the session-ended page', async () => {
    signIn([READ]);
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(FooterPage()).rejects.toThrow('redirect:/session-ended');
  });

  it('says the content is unavailable when the API cannot be reached', async () => {
    signIn([READ]);
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    render(await FooterPage());
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(screen.queryByTestId('editor')).toBeNull();
  });
});
