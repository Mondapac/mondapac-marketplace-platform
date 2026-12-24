// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast, Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { TeamAccessCard } from './team-access-card.tsx';
import type { PendingTeamAccess } from './team-access-types.ts';

const call = vi.mocked(callApi);
const copy = messages.identity.team['access-update'];
const pending: PendingTeamAccess = {
  revision: 1,
  roles: [
    {
      roleId: 'r-books',
      seedCode: 'bookkeeper',
      members: 0,
      addedKeys: ['reporting.seller-report.export'],
    },
    {
      roleId: 'r-stock',
      seedCode: 'catalogue-stock',
      members: 2,
      addedKeys: ['inventory.stock.edit', 'inventory.stock.view'],
    },
  ],
};

function show(update: PendingTeamAccess = pending) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StepUpProvider>
        <TeamAccessCard pending={update} csrfToken="csrf" />
        <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
}
const openDialog = () => {
  fireEvent.click(screen.getByText(copy.card.action));
  return screen.getByRole('dialog');
};

const scrolledTo: Element[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolledTo.push(this);
  };
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  toast.dismiss();
});

describe('Update team access (seller panel upgrade 0.3; R15)', () => {
  it('lists every added ability per role, the held roles first, and what does not change', () => {
    show();
    const dialog = openDialog();

    expect(call).not.toHaveBeenCalled();
    expect([...dialog.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'Catalogue and Stock',
      'Bookkeeper',
      copy.dialog.unchanged,
    ]);
    const items = [...dialog.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([
      'See stock',
      'Change stock',
      'Download sales reports',
      copy.dialog.custom,
      copy.dialog.owner,
      copy.dialog.excluded,
    ]);
    expect(within(dialog).getByText('2 members')).toBeTruthy();
    expect(within(dialog).getByText('No members yet')).toBeTruthy();
  });

  it('confirms the revision it showed, once, then refreshes the page', async () => {
    call.mockResolvedValue({ ok: true, body: { code: 'team-access.confirmed' } } as never);
    show();
    openDialog();
    const confirm = screen.getByText(copy.dialog.confirm);
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]?.slice(0, 3)).toEqual([
      'POST',
      'identity/seller/team-access-update',
      { revision: 1 },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText(copy.toast)).toBeTruthy();
  });

  it('closing the list changes nothing', () => {
    show();
    openDialog();
    fireEvent.click(screen.getByText(copy.dialog.cancel));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('a list that changed meanwhile closes and loads again; another failure stays in the dialog', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'team-access.changed' },
    } as never);
    show();
    openDialog();
    fireEvent.click(screen.getByText(copy.dialog.confirm));
    expect(
      await screen.findByText(messages.identity.team.reason['team-access'].changed),
    ).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 403, code: 'access.denied' },
    } as never);
    const dialog = openDialog();
    fireEvent.click(screen.getByText(copy.dialog.confirm));
    const problem = await within(dialog).findByText(messages.identity.team.reason.access.denied);
    // Above the list and scrolled to: the list is longer than the screen.
    const intro = within(dialog).getByText(copy.dialog.intro);
    expect(problem.compareDocumentPosition(intro)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(scrolledTo.some((node) => node.contains(problem))).toBe(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('hides itself when a role gains an ability this panel has no words for', () => {
    show({
      revision: 2,
      roles: [{ ...pending.roles[0]!, addedKeys: ['sellers.new-thing.manage'] }],
    });
    expect(screen.queryByText(copy.card.title)).toBeNull();
  });

  it('has words for every key the role seed offers', () => {
    // The API's append-only seed snapshot is the list of every addition that ever shipped.
    const snapshot = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, '../../../api/test/contracts/role-seed.snapshot.json'),
        'utf8',
      ),
    ) as { additions?: { key: string }[] }[];
    const keys = [...new Set(snapshot.flatMap((e) => (e.additions ?? []).map((a) => a.key)))];
    expect(keys.length).toBeGreaterThan(0);
    const wordless = keys.filter((key) => {
      const label = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          copy.ability,
        );
      return typeof label !== 'string' || label === '';
    });
    expect(wordless).toEqual([]);
  });
});
