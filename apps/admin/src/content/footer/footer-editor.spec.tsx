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
import { FooterEditor } from './footer-editor.tsx';
import type { FooterAdminView } from './footer-form.ts';
import { viewOf } from './test-data.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields?: { path: string; code: string }[]) => ({
  ok: false as const,
  failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
});

function mount(view: FooterAdminView = viewOf(), canEdit = true, canPublish = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <FooterEditor
        view={view}
        canEdit={canEdit}
        canPublish={canPublish}
        csrfToken="c1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const card = (name: string) => screen.getByRole('heading', { name }).closest('section, div')!;

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((method) => {
    if (method === 'GET') return Promise.resolve(ok({ defaultLocale: 'en-AU', categories: [] }));
    return Promise.resolve(ok(viewOf({ version: 4 })));
  });
});
afterEach(cleanup);

describe('the footer editor', () => {
  it('shows the published version and the unpublished changes', () => {
    mount();
    expect(screen.getByText('Published: version 2')).toBeTruthy();
    expect(screen.getByText('Unpublished changes')).toBeTruthy();
  });

  it('marks a link to a page that is not live', () => {
    mount();
    expect(screen.getAllByText('Page not live').length).toBeGreaterThan(0);
  });

  it('keeps Publish off until the draft is saved and has changes', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Publish' }).matches(':disabled')).toBe(false);
    fireEvent.change(screen.getByLabelText('About text'), { target: { value: 'New text.' } });
    expect(screen.getByRole('button', { name: 'Publish' }).matches(':disabled')).toBe(true);
    expect(screen.getByText('Save the draft first.')).toBeTruthy();
  });

  it('saves the draft with the version it was loaded from', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('About text'), { target: { value: 'New text.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'storefront/admin/footer/draft',
        expect.anything(),
        'c1',
      ),
    );
    const body = call.mock.calls.find((c) => c[0] === 'PUT')![2] as {
      expectedVersion: number;
      document: { about: { text: string } };
    };
    expect(body.expectedVersion).toBe(3);
    expect(body.document.about.text).toBe('New text.');
    await expectToast('Draft saved.', 'success');
  });

  it('picks a trust icon from drawn shapes and sends its key', async () => {
    mount();
    const group = screen.getAllByRole('group', { name: 'Icon' })[0]!;
    // The test view offers seal, truck and lock; each is drawn.
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(group.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3);
    fireEvent.click(within(group).getByRole('radio', { name: 'Lock' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call.mock.calls.some((c) => c[0] === 'PUT')).toBe(true));
    const body = call.mock.calls.find((c) => c[0] === 'PUT')![2] as {
      document: { trustBar: { items: { icon: string }[] } };
    };
    expect(body.document.trustBar.items[0]?.icon).toBe('lock');
  });

  it('does not call the API with an empty label, and marks the field', async () => {
    mount();
    fireEvent.change(screen.getAllByLabelText('Label')[0]!, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('This field is required.')).toBeTruthy();
    expect(call.mock.calls.some((c) => c[0] === 'PUT')).toBe(false);
  });

  it('shows what the API refused, next to the field', async () => {
    call.mockImplementation((method) =>
      method === 'GET'
        ? Promise.resolve(ok({ defaultLocale: 'en-AU', categories: [] }))
        : Promise.resolve(
            refused('validation.failed', 400, [{ path: 'about.text', code: 'markup' }]),
          ),
    );
    mount();
    fireEvent.change(screen.getByLabelText('About text'), { target: { value: 'ok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Use plain text only, without < or >.')).toBeTruthy();
  });

  it('offers a reload when another administrator saved first', async () => {
    call.mockImplementation((method) =>
      method === 'GET'
        ? Promise.resolve(ok({ defaultLocale: 'en-AU', categories: [] }))
        : Promise.resolve(refused('storefront.conflict')),
    );
    mount();
    fireEvent.change(screen.getByLabelText('About text'), { target: { value: 'ok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload the page' }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('publishes after a confirmation', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'storefront/admin/footer/publish',
        { expectedVersion: 3 },
        'c1',
      ),
    );
  });

  it('restores a published version into the draft', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Version history' }));
    const history = await screen.findByRole('dialog');
    // Version 2 is live: only version 1 can be restored.
    fireEvent.click(within(history).getByRole('button', { name: 'Restore' }));
    const confirm = await screen.findByText('Restore version 1?');
    fireEvent.click(within(confirm.closest('dialog')!).getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'storefront/admin/footer/restore',
        { expectedVersion: 3, version: 1 },
        'c1',
      ),
    );
  });

  it('is read only without the edit key: no save bar, no publish', () => {
    mount(viewOf(), false, false);
    expect(screen.getByText(/You can view the footer but not change it/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(screen.getByLabelText('About text').matches(':disabled')).toBe(true);
  });

  it('keeps the columns between two and four', () => {
    mount();
    const remove = screen.getAllByRole('button', { name: /^Remove (Shop|Help)$/u });
    expect(remove.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add column' }));
    expect(screen.getByText('3 of 4')).toBeTruthy();
  });

  it('shows a payment mark as a checkbox and the on/off states as switches', () => {
    mount();
    expect(screen.getByRole('checkbox', { name: 'Visa' }).matches(':checked')).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'Mastercard' }).matches(':checked')).toBe(false);
    expect(screen.getByRole('switch', { name: 'Show the trust bar' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Show the Back to top button' })).toBeTruthy();
    expect(card('Bottom bar')).toBeTruthy();
  });

  it('opens the preview in a modal from a button beside Publish', () => {
    mount();
    expect(screen.queryByTestId('footer-preview')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('footer-preview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));
    expect(screen.getByRole('button', { name: 'Mobile' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('hides a link to a page that is not live in the preview', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = screen.getByTestId('footer-preview');
    expect(within(preview).getByText('Offers')).toBeTruthy();
    expect(within(preview).queryByText('Browse products')).toBeNull();
  });

  it('warns about blocked words by path, never by text', () => {
    mount(viewOf({ blockedFields: ['about.text'] }));
    expect(screen.getByText('Text at about.text')).toBeTruthy();
  });
});
