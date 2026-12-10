// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../messages/en.json';
import type { AdminSession } from '../../../../../src/server/session.ts';
import FeatureSetEditPage from './page.tsx';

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
vi.mock('../../../../../src/attributes/feature-set-page.tsx', () => ({
  FeatureSetPage: (props: { readonly code: string; readonly canEdit: boolean }) => (
    <p data-testid="page" data-code={props.code} data-can-edit={String(props.canEdit)}>
      page
    </p>
  ),
}));

const session = (permissionKeys: string[]): AdminSession =>
  ({ permissionKeys, csrfToken: 'csrf-9' }) as unknown as AdminSession;
const open = async (code: string) =>
  render(await FeatureSetEditPage({ params: Promise.resolve({ code }) }));

describe('admin attribute set page', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('opens the set the address names, under the Attribute sets menu item', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['catalog.attribute.view', 'catalog.attribute.edit']),
    });
    const { container } = await open('fresh%20meat');
    expect(screen.getByTestId('page').getAttribute('data-code')).toBe('fresh meat');
    expect(screen.getByTestId('page').getAttribute('data-can-edit')).toBe('true');
    expect(container.querySelector('[data-active="feature-sets"]')).not.toBeNull();
  });

  it('is read only without the edit key, and closed without the view key', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(['catalog.attribute.view']) });
    await open('pantry');
    expect(screen.getByTestId('page').getAttribute('data-can-edit')).toBe('false');
    cleanup();
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([]) });
    await open('pantry');
    expect(screen.queryByTestId('page')).toBeNull();
    expect(screen.getByText(/You do not have access to attribute sets/)).toBeTruthy();
  });
});
