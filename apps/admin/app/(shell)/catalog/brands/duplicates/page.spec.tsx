// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../messages/en.json';
import type { AdminSession } from '../../../../../src/server/session.ts';
import BrandDuplicatesPage from './page.tsx';

const mocks = vi.hoisted(() => ({ session: vi.fn() }));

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
vi.mock('../../../../../src/brands/duplicates-view.tsx', () => ({
  DuplicatesView: ({ title, canEdit }: { readonly title: string; readonly canEdit: boolean }) => (
    <p data-testid="view" data-title={title} data-can-edit={String(canEdit)}>
      view
    </p>
  ),
}));

const session = (permissionKeys: string[]): AdminSession =>
  ({ permissionKeys, csrfToken: 'csrf-9', accountId: 'acc-1' }) as unknown as AdminSession;
const open = async () => render(await BrandDuplicatesPage());

describe('admin duplicate brands page', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('shows the queue to a reader, with the Brands menu item active, and the writes to an editor', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(['catalog.brand.read']) });
    const { container } = await open();
    expect(screen.getByTestId('view').getAttribute('data-title')).toBe('Duplicate brands');
    expect(screen.getByTestId('view').getAttribute('data-can-edit')).toBe('false');
    expect(container.querySelector('[data-active="brands"]')).not.toBeNull();
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['catalog.brand.read', 'catalog.brand.edit']),
    });
    await open();
    expect(screen.getByTestId('view').getAttribute('data-can-edit')).toBe('true');
  });

  it('shows a no-access message without the read key', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(['catalog.brand.edit']) });
    await open();
    expect(screen.queryByTestId('view')).toBeNull();
    expect(screen.getByText('Your role cannot see brands.')).toBeTruthy();
  });
});
