// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageContent } from './page-content.tsx';
import type { Layout } from './layout-types.ts';
import type { PageDetail } from './page-types.ts';
import { SEC_B, layoutPage } from './test-data.ts';

const call = vi.mocked(callApi);

function mount(detail: PageDetail = layoutPage()) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent page={detail} canEdit csrfToken="csrf-1" zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );
}
const ok = (body: PageDetail) => ({ ok: true as const, status: 200, body });
const withLayout = (layout: Layout, revision = 5): PageDetail => {
  const base = layoutPage();
  return { ...base, draft: { ...base.draft, layout, layoutRevision: revision } };
};

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** The Settings buttons of the page's sections, in page order. */
const settingsButtons = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-settings]'));
const open = (index: number) => {
  const button = settingsButtons()[index]!;
  button.focus();
  fireEvent.click(button);
};
const panel = () => screen.getByRole('dialog', { name: /^Section settings/u });
const inPanel = () => within(panel());

describe('the section settings panel', () => {
  it('opens one panel for one section, named by its place, with the title focused', () => {
    mount();
    open(1);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Section settings Main · Section 1' })).toBeTruthy();
    expect(document.activeElement).toBe(
      inPanel().getByRole('heading', { name: 'Section settings' }),
    );
    expect(inPanel().getByText('2 of 3')).toBeTruthy();
  });

  it('walks the sections across the slots, and stops at the ends', () => {
    mount();
    open(0);
    const previous = inPanel().getByRole('button', { name: 'Previous section' });
    expect((previous as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(inPanel().getByRole('button', { name: 'Next section: Section 1' }));
    fireEvent.click(inPanel().getByRole('button', { name: 'Next section: Section 2' }));
    expect(screen.getByRole('dialog', { name: 'Section settings Main · Section 2' })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const next = inPanel().getByRole('button', { name: 'Next section' });
    expect((next as HTMLButtonElement).disabled).toBe(true);
  });

  it('returns focus to the Settings button of the section last shown', async () => {
    mount();
    open(1);
    fireEvent.click(inPanel().getByRole('button', { name: 'Next section: Section 2' }));
    fireEvent.click(inPanel().getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(settingsButtons()[2]));
  });

  it('closes on Escape and on a press on the dimmed page', () => {
    mount();
    open(1);
    fireEvent(panel(), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    open(1);
    fireEvent.click(panel());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps a blocked choice reachable, says why, and does not send it', () => {
    mount();
    open(2);
    const inside = inPanel();
    const halves = inside.getByRole('radio', { name: 'Two columns, halves' });
    expect(halves.getAttribute('aria-disabled')).toBe('true');
    expect((halves as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(halves);
    const two = inside.getByRole('radio', { name: 'Two per row' });
    expect(two.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(two.getAttribute('aria-describedby')!)!.textContent).toContain(
      'Two per row needs at least two columns.',
    );
    fireEvent.click(two);
    fireEvent.click(inside.getByRole('radio', { name: 'All devices' }));
    expect(call).not.toHaveBeenCalled();
  });

  it('says why Narrow is off for a section of two columns', () => {
    mount();
    open(1);
    const narrow = inPanel().getByRole('radio', { name: 'Narrow' });
    expect(narrow.getAttribute('aria-disabled')).toBe('true');
    expect(inPanel().getByText('Narrow is only for one column.')).toBeTruthy();
  });

  it('says it saved, and takes the change back with its own Undo', async () => {
    const original = layoutPage().draft.layout!;
    const tinted: Layout = {
      ...original,
      main: [original.main![0]!, { ...original.main![1]!, background: 'tint' }],
    };
    call
      .mockResolvedValueOnce(ok(withLayout(tinted)))
      .mockResolvedValueOnce(ok(withLayout(original, 6)));
    mount();
    open(2);
    const undo = inPanel().getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(inPanel().getByText('Changes save to the draft')).toBeTruthy();
    fireEvent.click(inPanel().getByRole('radio', { name: 'Tint' }));
    expect(await inPanel().findByText('Saved to draft')).toBeTruthy();
    fireEvent.click(inPanel().getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]![2]).toMatchObject({ layoutRevision: 5, layout: original });
    expect(await inPanel().findByText('Undone: Section change')).toBeTruthy();
  });

  it('saves a title still being typed when Escape closes the panel', async () => {
    call.mockResolvedValueOnce(ok(withLayout(layoutPage().draft.layout!)));
    mount();
    open(2);
    const title = inPanel().getByLabelText(/^Section title/u);
    title.focus();
    fireEvent.change(title, { target: { value: 'Deals' } });
    fireEvent(panel(), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const sent = call.mock.calls[0]![2] as { layout: Layout };
    expect(sent.layout.main![1]).toMatchObject({ id: SEC_B, title: 'Deals' });
  });

  it('shows a refused change inside the panel, with the reload', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.layout-changed' },
    });
    mount();
    open(2);
    fireEvent.click(inPanel().getByRole('radio', { name: 'Tint' }));
    expect(await inPanel().findByText(/layout changed since you opened it/u)).toBeTruthy();
    expect(inPanel().getByRole('button', { name: /^Reload/u })).toBeTruthy();
    expect(screen.getAllByText(/layout changed since you opened it/u)).toHaveLength(1);
  });

  it('closes when its section is gone', async () => {
    const original = layoutPage().draft.layout!;
    const without: Layout = { ...original, main: [original.main![0]!] };
    call.mockResolvedValueOnce(ok(withLayout(without)));
    mount();
    open(2);
    fireEvent.click(inPanel().getByRole('radio', { name: 'Tint' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
