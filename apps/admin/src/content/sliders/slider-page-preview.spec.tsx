// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PreviewFrameOrigin } from '../pages/page-preview.tsx';
import { SliderPagePreview, type SliderPage } from './slider-page-preview.tsx';

// Preview page of the slider editor: which pages it offers, that each view asks for a new link,
// what it says when no page can be shown, and that only the buyer site's address is framed.

const call = vi.mocked(callApi);
const API = 'storefront/admin/sliders/s1';
const SITE = 'http://storefront.localhost:3003';
const HOME: SliderPage = { id: 'p1', title: 'Home', version: 'published', blocked: null };
const EID: SliderPage = { id: 'p2', title: 'Eid gifts', version: 'draft', blocked: null };
const LAMB: SliderPage = {
  id: 'p3',
  title: 'Category',
  version: 'published',
  blocked: 'page-kind',
};
const OLD: SliderPage = { id: 'p4', title: 'Old', version: 'draft', blocked: 'module-off' };
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
let links = 0;

function mount(
  pages: readonly SliderPage[] | null,
  {
    unsaved = false,
    origin = SITE,
    link = null,
  }: { readonly unsaved?: boolean; readonly origin?: string; readonly link?: unknown } = {},
) {
  call.mockImplementation((method) =>
    Promise.resolve(
      (method === 'GET'
        ? pages === null
          ? refused(503, 'access.unavailable')
          : ok({ pages })
        : (link ?? ok({ url: `${SITE}/page-preview?token=mpp1_${++links}`, version: 7 }))) as never,
    ),
  );
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PreviewFrameOrigin origin={origin}>
        <SliderPagePreview
          slider={{ id: 's1', name: 'Home top' }}
          unsaved={unsaved}
          csrfToken="c1"
          onClose={vi.fn()}
        />
      </PreviewFrameOrigin>
    </NextIntlClientProvider>,
  );
}
const frame = () => document.querySelector('iframe');
const asked = () =>
  call.mock.calls.filter(([method]) => method === 'POST').map(([, path, body]) => [path, body]);

beforeEach(() => {
  vi.clearAllMocks();
  links = 0;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Preview page of a slider', () => {
  it('frames the first page that can be shown, with one link for every size', async () => {
    mount([HOME]);
    await waitFor(() => expect(frame()?.src).toBe(`${SITE}/page-preview?token=mpp1_1`));
    expect(call).toHaveBeenCalledWith('GET', `${API}/pages`);
    expect(call).toHaveBeenCalledWith('POST', `${API}/page-preview`, { pageId: 'p1' }, 'c1');
    expect(screen.getByText('Home, as published, with version 7 of this slider')).toBeTruthy();
    expect(frame()?.getAttribute('sandbox')).not.toContain('top-navigation');
    expect(frame()?.getAttribute('referrerpolicy')).toBe('no-referrer');
    fireEvent.click(screen.getByRole('button', { name: 'Phone' }));
    expect(asked()).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: 'Page' })).toBeNull();
    expect(screen.queryByText(/not saved are not shown/)).toBeNull();
  });

  it('lets the admin choose a page and asks for a new link for it', async () => {
    mount([HOME, EID, LAMB, OLD]);
    await waitFor(() => expect(frame()).toBeTruthy());
    const pages = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Page' });
    expect([...pages.options].map((option) => option.text)).toEqual(['Home', 'Eid gifts']);
    expect(screen.getByText(/^Category: this kind of page has no preview yet/)).toBeTruthy();
    expect(screen.getByText('Old: the slider is switched off on this page.')).toBeTruthy();
    fireEvent.change(pages, { target: { value: 'p2' } });
    await waitFor(() => expect(frame()?.src).toContain('mpp1_2'));
    expect(asked().at(-1)).toEqual([`${API}/page-preview`, { pageId: 'p2' }]);
    expect(screen.getByText(/^Eid gifts, its draft/)).toBeTruthy();
  });

  it('says so when no page holds the slider, or none can be shown, and asks for no link', async () => {
    mount([]);
    expect(await screen.findByText(/not on any page yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Pages' }).getAttribute('href')).toBe(
      '/content/pages',
    );
    cleanup();
    mount([LAMB]);
    expect(await screen.findByText(/No page that holds this slider can be previewed/)).toBeTruthy();
    expect(asked()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Open in new tab' })).toBeNull();
  });

  it('says that unsaved changes are not in it', async () => {
    mount([HOME], { unsaved: true });
    expect(await screen.findByText(/not saved are not shown here/)).toBeTruthy();
  });

  it('frames nothing from another address or where the panel may not frame', async () => {
    mount([HOME], { link: ok({ url: 'javascript:alert(1)', version: 7 }) });
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    expect(frame()).toBeNull();
    cleanup();
    mount([HOME], { origin: 'https://other.example' });
    expect(await screen.findByText(/Use Open in new tab/)).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it('reads the pages again after a refusal or a fault, and leaves when signed out', async () => {
    mount([HOME], { link: refused(409, 'storefront.preview-not-available') });
    expect(await screen.findByText(/no longer shows the slider/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(asked()).toHaveLength(2));
    cleanup();
    mount(null);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    cleanup();
    mount([HOME], { link: refused(401, 'access.unauthenticated') });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/session-ended'));
  });

  it('opens a new tab on a link of its own, with no opener, and closes it when refused', async () => {
    const tab = { opener: {}, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    mount([HOME]);
    await waitFor(() => expect(frame()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }));
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(`${SITE}/page-preview?token=mpp1_2`),
    );
    expect(tab.opener).toBeNull();
    call.mockResolvedValue(refused(503, 'storefront.preview-unavailable'));
    fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }));
    expect(await screen.findByText(/could not be opened/)).toBeTruthy();
    expect(tab.close).toHaveBeenCalled();
  });
});
