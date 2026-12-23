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
import { PageVersions } from './page-versions.tsx';
import type { PageDetail, VersionChangeCounts } from './page-types.ts';
import { ID, page } from './test-data.ts';

const call = vi.mocked(callApi);
const V1 = '0190a000-0000-7000-8000-0000000000c1';
const V2 = '0190a000-0000-7000-8000-0000000000c2';
const V3 = '0190a000-0000-7000-8000-0000000000c3';
const none: VersionChangeCounts = {
  sectionsAdded: 0,
  sectionsRemoved: 0,
  sectionsChanged: 0,
  modulesAdded: 0,
  modulesRemoved: 0,
  modulesChanged: 0,
  modulesSwitched: 0,
  modulesMoved: 0,
  settingsChanged: 0,
};
const versions: PageDetail['versions'] = [
  {
    id: V1,
    versionNo: 1,
    state: 'retired',
    createdAt: '2026-10-01T02:00:00Z',
    publishedAt: '2026-10-02T02:00:00Z',
    name: null,
    by: { displayName: 'Omid' },
    hasSettings: false,
    baseline: true,
    changes: {
      counts: { ...none, modulesAdded: 2 },
      total: 2,
      lines: [
        { kind: 'module-added', slot: 'hero', module: 'banner', name: null, fields: [] },
        { kind: 'module-added', slot: 'main', module: 'product-shelf', name: null, fields: [] },
      ],
    },
  },
  {
    id: V2,
    versionNo: 2,
    state: 'published',
    createdAt: '2026-11-01T01:00:00Z',
    publishedAt: '2026-11-01T02:00:00Z',
    name: 'Spring sale',
    by: { displayName: null },
    hasSettings: true,
    baseline: false,
    changes: {
      counts: { ...none, sectionsAdded: 1, modulesChanged: 1, settingsChanged: 2 },
      total: 3,
      lines: [
        { kind: 'section-added', slot: 'main', module: null, name: 'Picks', fields: [] },
        {
          kind: 'module-changed',
          slot: 'hero',
          module: 'banner',
          name: null,
          fields: ['title', 'image'],
        },
        { kind: 'settings-changed', slot: null, module: null, name: null, fields: ['slug'] },
      ],
    },
  },
  {
    id: V3,
    versionNo: 3,
    state: 'draft',
    createdAt: '2026-11-02T02:00:00Z',
    publishedAt: null,
    name: null,
    by: { displayName: 'Sara' },
    hasSettings: false,
    baseline: false,
    changes: { counts: none, total: 0, lines: [] },
  },
];

function mount(detail: PageDetail = page({ versions }), canEdit = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageVersions
        page={detail}
        canEdit={canEdit}
        canPublish={false}
        canArchive={false}
        csrfToken="c1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const refused = (code: string, status = 409) => ({
  ok: false as const,
  failure: { status, code },
});
const opened = (name: RegExp | string) => {
  const card = screen.getByRole('button', { name });
  if (card.getAttribute('aria-expanded') === 'false') fireEvent.click(card);
};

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

describe('the Versions tab', () => {
  it('lists the versions newest first as cards with name, state, summary, who and when', () => {
    mount();
    const cards = within(screen.getByRole('list', { name: 'Versions of this page' })).getAllByRole(
      'listitem',
    );
    expect(cards).toHaveLength(3);
    expect(cards[0]!.textContent).toContain('Version 3');
    expect(cards[0]!.textContent).toContain('Draft');
    expect(cards[0]!.textContent).toContain('No changes');
    expect(cards[0]!.textContent).toContain('Sara · ');
    expect(cards[1]!.textContent).toContain('Version 2 · Spring sale');
    expect(cards[1]!.textContent).toContain(
      '1 section added, 1 module changed, Page settings changed',
    );
    expect(cards[1]!.textContent).toContain('Former team member · ');
    expect(cards[2]!.textContent).toContain('First version · 2 changes');
    // The newest card starts open, the others closed.
    expect(cards[0]!.querySelector('button')!.getAttribute('aria-expanded')).toBe('true');
    expect(cards[1]!.querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens a card to its changes, naming what changed and never a value', () => {
    mount();
    opened(/Version 2 · Spring sale/);
    expect(screen.getByText('Section “Picks” added')).toBeTruthy();
    expect(screen.getByText('Banner in Hero changed: title, image')).toBeTruthy();
    expect(screen.getByText('Page settings changed: address')).toBeTruthy();
  });

  it('shows every change of every version in the Changes view', () => {
    mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Changes' }));
    const table = screen.getByRole('table', { name: 'Changes in every version, newest first' });
    const rows = within(table).getAllByRole('row');
    // A header row and five lines (version 3 changed nothing).
    expect(rows).toHaveLength(6);
    expect(rows[1]!.textContent).toContain('Version 2 · Spring sale');
    expect(rows[1]!.textContent).toContain('Section “Picks” added');
    expect(rows[1]!.textContent).toContain('Former team member');
    expect(rows[5]!.textContent).toContain('Omid');
  });

  it('offers Restore for the live and earlier versions, Discard only on the draft', () => {
    mount();
    opened(/Version 1/);
    opened(/Version 2/);
    expect(screen.getByRole('button', { name: 'Restore version 1 to draft…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore version 2 to draft…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Restore version 3 to draft…' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Discard draft' })).toHaveLength(1);
  });

  it('offers no Discard when nothing was published, and nothing at all without the edit key', () => {
    mount(page({ versions: [versions[2]!] }));
    expect(screen.queryByRole('button', { name: 'Discard draft' })).toBeNull();
    cleanup();
    mount(page({ versions }), false);
    opened(/Version 1/);
    expect(screen.queryByRole('button', { name: /^Restore version/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Name…' })).toBeNull();
    cleanup();
    mount(page({ versions, status: 'archived' }));
    expect(screen.queryByRole('button', { name: /^Restore version/ })).toBeNull();
  });

  it('says so when no version was saved', () => {
    mount(page({ versions: [] }));
    expect(screen.getByText('No version was saved yet.')).toBeTruthy();
  });

  it('asks first, then copies the version into the draft and reads the page again', async () => {
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    mount();
    opened(/Version 1/);
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 1 to draft…' }));
    expect(
      screen.getByText(/replaces the current draft, including any unpublished changes/),
    ).toBeTruthy();
    // Version 1 held no page settings, so there is nothing to choose.
    expect(screen.queryByRole('group', { name: 'What to bring back', hidden: true })).toBeNull();
    expect(call).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `storefront/admin/pages/${ID}/restore`,
      { versionId: V1 },
      'c1',
    );
    await expectToast('Version 1 copied into the draft.', 'success');
  });

  it('lets the admin bring the page settings back too, only when the version held some', async () => {
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    mount();
    opened(/Version 2/);
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 2 to draft…' }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', {
        name: /Content and layout only/,
        hidden: true,
      }).checked,
    ).toBe(true);
    fireEvent.click(
      within(dialog).getByRole('radio', {
        name: /Content, layout and page settings/,
        hidden: true,
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `storefront/admin/pages/${ID}/restore`,
      { versionId: V2, scope: 'content-and-settings' },
      'c1',
    );
    await expectToast('Version 2 and its page settings copied into the draft.', 'success');
  });

  it('sends the layout revision it saw, so an older editor is refused', async () => {
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    const base = page({ versions });
    mount({ ...base, draft: { ...base.draft, layoutRevision: 7 } });
    opened(/Version 1/);
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 1 to draft…' }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]![2]).toEqual({ versionId: V1, layoutRevision: 7 });
  });

  it('words a version that is gone', async () => {
    call.mockResolvedValue(refused('storefront.version-not-found', 404));
    mount();
    opened(/Version 1/);
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 1 to draft…' }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore to draft', hidden: true }));
    await screen.findByText('This version no longer exists. Reload the page.');
    expect(router.refresh).not.toHaveBeenCalled();
    // Trying again would fail the same way: the dialog offers the reload instead.
    expect(
      within(dialog).queryByRole('button', { name: 'Restore to draft', hidden: true }),
    ).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reload the page', hidden: true }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('names a version, and clears the name', async () => {
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    mount();
    opened(/Version 1/);
    fireEvent.click(
      within(screen.getAllByRole('listitem')[2]!).getByRole('button', { name: 'Name…' }),
    );
    const dialog = screen.getByRole('dialog', { hidden: true });
    const field = within(dialog).getByLabelText<HTMLInputElement>('Name');
    fireEvent.change(field, { target: { value: '  Launch  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save name', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `storefront/admin/pages/${ID}/versions/${V1}/name`,
      { name: 'Launch' },
      'c1',
    );
    await expectToast('Version 1 named.', 'success');

    cleanup();
    vi.clearAllMocks();
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    mount();
    opened(/Version 2/);
    fireEvent.click(
      within(screen.getAllByRole('listitem')[1]!).getByRole('button', { name: 'Rename…' }),
    );
    const second = screen.getByRole('dialog', { hidden: true });
    expect(within(second).getByLabelText<HTMLInputElement>('Name').value).toBe('Spring sale');
    fireEvent.click(within(second).getByRole('button', { name: 'Remove name', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `storefront/admin/pages/${ID}/versions/${V2}/name`,
      { name: null },
      'c1',
    );
  });

  it('refuses a name over 80 characters before asking the server', () => {
    mount();
    opened(/Version 1/);
    fireEvent.click(
      within(screen.getAllByRole('listitem')[2]!).getByRole('button', { name: 'Name…' }),
    );
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'x'.repeat(81) } });
    expect(within(dialog).getByText(/Use at most 80 characters/)).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save name', hidden: true })
        .disabled,
    ).toBe(true);
  });

  it('asks before discarding the draft, names the version it returns to, and reads the page again', async () => {
    call.mockResolvedValue({ ok: true as const, status: 200, body: page({ versions }) });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(within(dialog).getByText(/goes back to version 2, which buyers see now/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard draft', hidden: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `storefront/admin/pages/${ID}/discard-draft`,
      {},
      'c1',
    );
    await expectToast('The draft was discarded.', 'success');
  });

  it('offers a reload when there is no longer a draft to discard', async () => {
    call.mockResolvedValue(refused('storefront.nothing-to-discard'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard draft', hidden: true }));
    await screen.findByText('There is no draft to discard. Reload the page.');
    expect(
      within(dialog).getByRole('button', { name: 'Reload the page', hidden: true }),
    ).toBeTruthy();
  });

  it('previews an earlier version by its id, with no preview for the draft card', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        url: 'https://shop.example/page-preview?token=mpp1_x',
        expiresAt: '2026-11-02T03:00:00Z',
        version: 'earlier',
        versionNo: 1,
      },
    });
    mount();
    opened(/Version 1/);
    opened(/Version 2/);
    expect(screen.getAllByRole('button', { name: /^Preview version/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Preview version 3' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview version 1' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `storefront/admin/pages/${ID}/preview`,
        { versionId: V1 },
        'c1',
      ),
    );
    expect(await screen.findByText('Version 1 as it was saved')).toBeTruthy();
  });

  it('lets a reader preview but not restore or name', () => {
    mount(page({ versions }), false);
    opened(/Version 1/);
    opened(/Version 2/);
    expect(screen.getAllByRole('button', { name: /^Preview version/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Restore version/ })).toBeNull();
  });
});
