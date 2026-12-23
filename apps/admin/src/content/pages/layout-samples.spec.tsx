// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import implied from './samples/admin-detail-implied.json';
import stored from './samples/admin-detail-stored.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageContent } from './page-content.tsx';
import type { PageDetail } from './page-types.ts';

// Real answers of the layout API (PR 2.1: use case + serializer), copied from
// handoffs/page-editor/samples. The editor must read them as they are.
const call = vi.mocked(callApi);
const mount = (detail: unknown) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent
        page={detail as PageDetail}
        canEdit
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the section editor on real layout API answers', () => {
  it('reads an implied layout: one section per module, every module shown', () => {
    mount(implied);
    const main = screen.getByRole('region', { name: 'Main' });
    expect(within(main).getAllByRole('heading', { level: 3 })).toHaveLength(4);
    expect(within(main).getAllByText('One column · Content width')).toHaveLength(4);
  });

  it('reads a stored layout with its title, columns and tint', () => {
    mount(stored);
    const main = screen.getByRole('region', { name: 'Main' });
    expect(within(main).getByRole('heading', { name: 'Deals and dates' })).toBeTruthy();
    expect(within(main).getByText(/Two columns, two thirds and one third/u)).toBeTruthy();
    expect(within(main).getAllByText(/^Column \d$/u).length).toBeGreaterThanOrEqual(4);
  });

  it('sends the answer’s own layoutRevision with a layout change', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: stored as unknown as PageDetail });
    mount(stored);
    const main = screen.getByRole('region', { name: 'Main' });
    fireEvent.click(within(main).getAllByRole('button', { name: /^Section actions for/u })[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [method, path, body] = call.mock.calls[0]!;
    expect(method).toBe('PUT');
    expect(String(path)).toMatch(/\/draft\/layout$/u);
    expect(body).toMatchObject({ layoutRevision: stored.draft.layoutRevision });
  });
});
