// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { toast } from '@mondapac/ui';
import { callApi } from '../../api/client.ts';
import { answerOf, viewOf } from '../../../test/site-menus-data.ts';
import { LeftMenuEditor } from './left-menu-editor.tsx';
import type { LeftMenuDocument, LeftMenuView } from './site-menu-types.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields: { path: string; code: string }[] = []) => ({
  ok: false as const,
  failure: { status, code, details: { fields } },
});
let write: (body: { document?: LeftMenuDocument }) => unknown;

function mount(view: LeftMenuView = viewOf(), gates = { canEdit: true, canPublish: true }) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <LeftMenuEditor
        view={view}
        gates={gates}
        csrfToken="c1"
        zone="Australia/Brisbane"
        megaMenusLink
      />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const sent = () => (writes().at(-1)?.[2] as { document: LeftMenuDocument }).document;
/** Waits until the live names are read. */
/** The items card, by its heading. */
const itemsCard = (count: number) =>
  screen.getByRole('heading', { name: `Items, ${count} of 12` }).closest('section')!;
const ready = () => screen.findAllByRole('button', { name: /Offers/ });

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  write = (body) =>
    ok(
      viewOf({
        version: 5,
        hasDraftChanges: true,
        ...(body.document === undefined
          ? {}
          : { draft: { ...viewOf().draft, document: body.document } }),
      }),
    );
  call.mockImplementation((method, path, body) =>
    Promise.resolve((method === 'GET' ? ok(answerOf(path)) : write(body ?? {})) as never),
  );
});
afterEach(cleanup);

describe('the left menu editor', () => {
  it('lists the items between the fixed rows, with the Show more line and the hidden ones', async () => {
    mount();
    await ready();
    const items = itemsCard(5);
    const text = items.textContent ?? '';
    expect(text.indexOf('Browse products')).toBeLessThan(text.indexOf('Our sellers'));
    expect(text.indexOf('Our sellers')).toBeLessThan(text.indexOf('Show more line'));
    expect(text.indexOf('Show more line')).toBeLessThan(text.indexOf('Blog'));
    expect(text.indexOf('Blog')).toBeLessThan(text.indexOf('My account'));
    // The page list read went through the site menus' own route.
    expect(
      call.mock.calls.some(([, path]) =>
        path.startsWith('storefront/admin/site-menus/link-pages?'),
      ),
    ).toBe(true);
    expect(call.mock.calls.some(([, path]) => path.startsWith('storefront/admin/link-pages'))).toBe(
      false,
    );
  });

  it('changes a label and saves the whole document with the version it was loaded from', async () => {
    mount();
    await ready();
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: '  Deals ' },
    });
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]![0]).toBe('PUT');
    expect(writes()[0]![1]).toBe('storefront/admin/site-menus/left/draft');
    expect(writes()[0]![2]).toMatchObject({ expectedVersion: 4 });
    expect(sent().items[0]!.label).toBe('Deals');
    expect(sent().showMoreAfter).toBe(2);
    await expectToast('Draft saved.');
  });

  it('switches a link off for buyers and keeps it in the menu', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'Show to buyers' }));
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().items[0]).toMatchObject({ id: 'offers', shown: false });
    expect(sent().items).toHaveLength(5);
  });

  it('switches the Show more line off', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'Show more line' }));
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().showMoreAfter).toBeNull();
  });

  it('removes a link with an Undo', async () => {
    mount();
    await ready();
    press('Remove');
    await agree();
    expect(itemsCard(4)).toBeTruthy();
    await expectToast('Offers removed.');
    // A change made after the removal is kept when the link comes back.
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: 'Makers' },
    });
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1];
    act(() => options?.action?.onClick());
    expect(itemsCard(5)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Offers' })).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().items.map((item) => item.label ?? item.id)).toEqual([
      'offers',
      'Makers',
      'help',
      'gift-cards',
      'Blog',
    ]);
    expect(sent().showMoreAfter).toBe(2);
  });

  it('checks a label before asking the API', async () => {
    mount();
    await ready();
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: 'x'.repeat(41) },
    });
    press('Save draft');
    expect(await screen.findByText('Check the marked links and try again.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('adds the usual links the draft lacks', async () => {
    mount();
    await ready();
    press('More actions');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add the usual links' }));
    await expectToast('2 links added. Save the draft, then publish it.');
    expect(itemsCard(7)).toBeTruthy();
  });

  it('resets the draft to the default links after asking', async () => {
    mount();
    await ready();
    press('More actions');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to default' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Reset to the default links?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Reset the draft' }));
    expect(itemsCard(4)).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('publishes the saved draft after showing what changes', async () => {
    mount();
    await ready();
    press('Publish');
    const dialog = within(screen.getByRole('dialog', { name: 'Publish the left menu?' }));
    expect(dialog.getByText('Added: Gift cards (Not live), Blog')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      'storefront/admin/site-menus/left/publish',
      { expectedVersion: 4 },
      'c1',
    ]);
    await expectToast('Left menu published.');
  });

  it('words a draft that changed under the admin and offers the reload', async () => {
    write = () => refused('storefront.conflict');
    mount();
    await ready();
    press('Publish');
    const dialog = within(screen.getByRole('dialog', { name: 'Publish the left menu?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Publish' }));
    expect(await dialog.findByText(/Someone else changed this menu/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Reload the page' }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('restores an earlier version into the draft', async () => {
    mount();
    await ready();
    press('Version history');
    press('Restore version 2');
    const dialog = within(screen.getByRole('dialog', { name: 'Restore version 2 to the draft?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      'storefront/admin/site-menus/left/restore',
      { expectedVersion: 4, version: 2 },
      'c1',
    ]);
    await expectToast('Version 2 copied into the draft.');
  });

  it('shows the menu without controls to who may only read it', () => {
    mount(viewOf(), { canEdit: false, canPublish: false });
    expect(screen.getByText(/view this menu but not change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add items' })).toBeNull();
    // Without the edit key the page list is not read.
    expect(call.mock.calls.some(([, path]) => path.includes('link-pages'))).toBe(false);
  });

  it('draws the desktop preview with Show more, leaving out what buyers do not get', async () => {
    mount();
    await ready();
    const preview = within(screen.getByRole('region', { name: 'Preview' }));
    expect(preview.getByText('Our sellers')).toBeTruthy();
    // Gift cards is not live: left out.
    expect(preview.queryByText('Gift cards')).toBeNull();
    expect(preview.queryByText('Blog')).toBeNull();
    fireEvent.click(preview.getByRole('button', { name: 'Show more' }));
    expect(preview.getByText('Blog')).toBeTruthy();
  });

  it('explains a menu that is not open yet', () => {
    mount(viewOf({ open: false }));
    expect(screen.getByText(/still edited in the older Menus form/)).toBeTruthy();
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
  });
});
