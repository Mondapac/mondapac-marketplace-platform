// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { PageDetail } from '../pages/page-types.ts';
import { page, placement } from '../pages/test-data.ts';
import { NavigationEditor } from './navigation-editor.tsx';

const call = vi.mocked(callApi);
const CAT = '0190a000-0000-7000-8000-0000000000d1';
const CAT2 = '0190a000-0000-7000-8000-0000000000d2';
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields?: { path: string; code: string }[]) => ({
  ok: false as const,
  failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
});

const nav = (over: Partial<PageDetail> = {}): PageDetail =>
  page({
    id: null,
    kind: 'system',
    systemKey: 'navigation',
    status: 'published',
    hasDraft: true,
    publishedVersionNo: 1,
    draft: {
      versionNo: 2,
      updatedAt: '2026-11-02T02:00:00Z',
      settings: null,
      placements: {
        rail: [placement({ id: 'r1', module: 'nav-link', config: { label: 'Offers' } })],
        'drawer-categories': [
          placement({ id: 'c1', module: 'nav-category', config: { categoryId: CAT } }),
          placement({
            id: 'c2',
            module: 'nav-category',
            config: { categoryId: CAT2, label: 'Fresh meat' },
          }),
        ],
      },
    },
    versions: [
      {
        id: 'v1',
        versionNo: 1,
        state: 'published',
        createdAt: '2026-10-01T01:00:00Z',
        publishedAt: '2026-10-02T01:00:00Z',
      },
      {
        id: 'v2',
        versionNo: 2,
        state: 'draft',
        createdAt: '2026-11-02T01:00:00Z',
        publishedAt: null,
      },
    ],
    ...over,
  });

function mount(detail = nav(), canEdit = true, canApprove = false) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NavigationEditor
        page={detail}
        canEdit={canEdit}
        canApprove={canApprove}
        csrfToken="c1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const section = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((method, path) => {
    if (method === 'GET' && path === 'catalog/admin/categories') {
      return Promise.resolve(
        ok({
          defaultLocale: 'en-AU',
          categories: [
            { id: CAT, status: 'active', depth: 0, names: [{ locale: 'en-AU', name: 'Dairy' }] },
            { id: CAT2, status: 'active', depth: 0, names: [{ locale: 'en-AU', name: 'Meat' }] },
          ],
        }),
      );
    }
    if (method === 'GET') return Promise.resolve(ok({ pages: [] }));
    return Promise.resolve(ok(nav()));
  });
});
afterEach(cleanup);

describe('the Browse menu editor', () => {
  const browse = () => section('Browse: shop by category');
  const putBody = () =>
    call.mock.calls.find(([method]) => method === 'PUT')?.[2] as {
      slots: Record<string, { config: { categoryId: string; label?: string } }[]>;
    };

  it('shows only the Browse categories, with their count, and points to the left menu', async () => {
    mount();
    expect(within(browse()).getByText(/2 of 30/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Left menu' })).toBeNull();
    expect(screen.queryByText('Browse: popular and suggested')).toBeNull();
    const link = screen.getByRole('link', { name: 'Menus › Left menu' });
    expect(link.getAttribute('href')).toBe('/content/menus/left');
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', 'catalog/admin/categories'));
  });

  it('is read-only without the edit key: no controls, a note', () => {
    mount(nav(), false);
    expect(screen.getByText(/view the Browse menu but not change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save to draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for version/ })).toBeNull();
  });

  it('saves only the Browse categories, in order, after a local change', async () => {
    mount();
    fireEvent.change(screen.getAllByLabelText('Label (optional)')[0]!, {
      target: { value: 'Milk' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move Fresh meat up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'storefront/admin/navigation/draft',
        expect.anything(),
        'c1',
      ),
    );
    // The left menu has its own editor: its slot is not sent at all.
    expect(Object.keys(putBody().slots)).toEqual(['drawer-categories']);
    expect(putBody().slots['drawer-categories']!.map((entry) => entry.config.label)).toEqual([
      'Fresh meat',
      'Milk',
    ]);
    await expectToast('Saved to draft.', 'success');
  });

  it('adds, switches off and removes rows locally', () => {
    mount();
    fireEvent.click(within(browse()).getByRole('button', { name: /^Add/ }));
    expect(within(browse()).getByText(/3 of 30/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Fresh meat to buyers' }));
    expect(
      screen
        .getByRole('switch', { name: 'Show Fresh meat to buyers' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Fresh meat' }));
    expect(within(browse()).getByText(/2 of 30/)).toBeTruthy();
    expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(false);
  });

  it('says what buyers see while the list is empty', () => {
    const base = nav();
    mount({
      ...base,
      draft: { ...base.draft, placements: { ...base.draft.placements, 'drawer-categories': [] } },
    });
    expect(within(browse()).getByText(/Buyers will see the live category tree/)).toBeTruthy();
  });

  it('refuses a row without a category before asking the API', () => {
    mount();
    fireEvent.click(within(browse()).getByRole('button', { name: /^Add/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    expect(screen.getAllByText('Fill this in.').length).toBeGreaterThan(0);
    expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(false);
  });

  it('draws the API refusal on the row it names', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'PUT'
          ? refused('validation.failed', 400, [
              { path: 'slots.drawer-categories[1].config.label', code: 'length' },
            ])
          : ok({ pages: [], categories: [], defaultLocale: 'en-AU' }),
      ),
    );
    mount();
    fireEvent.change(screen.getAllByLabelText('Label (optional)')[0]!, {
      target: { value: 'Changed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    await screen.findByText('Use at most 40 characters.');
    expect(screen.getByText('Check the marked fields and try again.')).toBeTruthy();
  });

  it('gives Approve only to the holder of the key, and not with unsaved changes', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByText('Waiting for a platform administrator to approve.')).toBeTruthy();
    cleanup();
    mount(nav(), true, true);
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve.matches(':disabled')).toBe(false);
    fireEvent.change(screen.getAllByLabelText('Label (optional)')[0]!, {
      target: { value: 'Edited' },
    });
    expect(screen.getByRole('button', { name: 'Approve' }).matches(':disabled')).toBe(true);
    expect(screen.getByText('Save the draft first.')).toBeTruthy();
  });

  it('approves the draft version it holds and reads the page again', async () => {
    mount(nav(), true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve the Browse menu?', hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'storefront/admin/navigation/approve',
      { versionNo: 2, updatedAt: '2026-11-02T02:00:00Z' },
      'c1',
    );
    await expectToast('Browse menu approved.', 'success');
  });

  it('says why an old left-menu change in the draft blocks the approval', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'POST'
          ? refused('storefront.site-menu-waiting')
          : ok({ pages: [], categories: [], defaultLocale: 'en-AU' }),
      ),
    );
    mount(nav(), true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve the Browse menu?', hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve', hidden: true }));
    await screen.findByText(/Publish or change the left menu in Menus › Left menu first/);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('spins only the dialog button while approving, not Save to draft behind it', async () => {
    let finish: (value: never) => void = () => undefined;
    const reads = call.getMockImplementation()!;
    call.mockImplementation((method, ...rest) =>
      method === 'POST' ? new Promise((resolve) => (finish = resolve)) : reads(method, ...rest),
    );
    mount(nav(), true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve the Browse menu?', hidden: true });
    const confirm = within(dialog).getByRole('button', { name: 'Approve', hidden: true });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
    expect(screen.queryByRole('button', { name: 'Save to draft', hidden: true })).toBeNull();
    finish(refused('x', 503) as never);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBeNull());
  });

  it('words a draft that changed under the approver and offers the reload', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'POST'
          ? refused('storefront.draft-changed')
          : ok({ pages: [], categories: [], defaultLocale: 'en-AU' }),
      ),
    );
    mount(nav(), true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve the Browse menu?', hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve', hidden: true }));
    await screen.findByText(/draft changed after you opened this page/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reload the page', hidden: true }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('does not offer a restore while there are unsaved changes', () => {
    mount();
    fireEvent.change(screen.getAllByLabelText('Label (optional)')[0]!, {
      target: { value: 'Edited' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for version 1' }));
    expect(screen.getByRole('menuitem', { name: /^Restore…/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getAllByText(/Save or discard your changes before restoring/).length).toBe(2);
  });

  it('shows Shown or Hidden next to each switch', () => {
    mount();
    expect(within(browse()).getAllByText('Shown').length).toBe(2);
    fireEvent.click(screen.getByRole('switch', { name: 'Show Fresh meat to buyers' }));
    expect(within(browse()).getByText('Hidden')).toBeTruthy();
  });

  it('spins only the dialog button while restoring, not Save to draft behind it', async () => {
    let finish: (value: never) => void = () => undefined;
    const reads = call.getMockImplementation()!;
    call.mockImplementation((method, ...rest) =>
      method === 'POST' ? new Promise((resolve) => (finish = resolve)) : reads(method, ...rest),
    );
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for version 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restore…' }));
    const dialog = screen.getByRole('dialog', { name: 'Restore version 1?', hidden: true });
    const confirm = within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
    // Nothing is unsaved while a dialog runs, so the save bar (and its Save) is not there at all.
    expect(screen.queryByRole('button', { name: 'Save to draft', hidden: true })).toBeNull();
    finish(refused('x', 503) as never);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBeNull());
  });

  it('restores an earlier version after asking', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for version 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restore…' }));
    expect(screen.getByText(/replaces the current draft/)).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: 'Restore version 1?', hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'storefront/admin/navigation/restore',
      { versionId: 'v1' },
      'c1',
    );
    expect(screen.queryByRole('button', { name: 'Actions for version 2' })).toBeNull();
  });
});
