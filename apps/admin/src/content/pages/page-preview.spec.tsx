// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  PagePreview,
  PreviewFrameOrigin,
  framesIn,
  canPreviewPage,
  previewPath,
  previewUrl,
  previewVersions,
} from './page-preview.tsx';
import type { PageDetail } from './page-types.ts';
import { ID, page } from './test-data.ts';

// The page editor's Preview (PR 1.1): a new one-time link for each opening, each version and each
// new tab; the frame is sandboxed and sends no Referer; only an http(s) address is framed.

const call = vi.mocked(callApi);
const SITE = 'http://storefront.localhost:3003/page-preview?token=mpp1_';
const link = (n: number, version: 'draft' | 'published' = 'draft') => ({
  ok: true as const,
  status: 200,
  body: {
    url: `${SITE}${String(n).padStart(43, 'a')}`,
    expiresAt: '2026-12-22T10:15:00.000Z',
    version,
    versionNo: version === 'draft' ? 3 : 2,
  },
});
const refused = (code: string, status = 409) => ({
  ok: false as const,
  failure: { status, code },
});

function mount(
  detail: PageDetail = page(),
  origin: string | null = 'http://storefront.localhost:3003',
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PreviewFrameOrigin origin={origin}>
        <PagePreview page={detail} csrfToken="c1" />
      </PreviewFrameOrigin>
    </NextIntlClientProvider>,
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const frame = () => document.querySelector('iframe');

beforeEach(() => {
  vi.clearAllMocks();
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

describe('which pages and versions have a preview', () => {
  it('previews landing pages, the home page and information pages, never an archived page', () => {
    expect(canPreviewPage(page())).toBe(true);
    expect(canPreviewPage(page({ kind: 'system', id: null, systemKey: 'home' }))).toBe(true);
    expect(
      canPreviewPage(
        page({ kind: 'system', id: null, systemKey: 'about', templateKey: 'system.info' }),
      ),
    ).toBe(true);
    expect(
      canPreviewPage(
        page({ kind: 'system', id: null, systemKey: 'search', templateKey: 'system.search' }),
      ),
    ).toBe(false);
    expect(
      canPreviewPage(
        page({ kind: 'system', id: null, systemKey: 'club', templateKey: 'system.membership' }),
      ),
    ).toBe(true);
    expect(canPreviewPage(page({ status: 'archived' }))).toBe(false);
  });

  it('offers the draft first, then what buyers see', () => {
    expect(previewVersions(page())).toEqual(['draft', 'published']);
    expect(previewVersions(page({ hasDraft: false }))).toEqual(['published']);
    expect(previewVersions(page({ publishedVersionNo: null }))).toEqual(['draft']);
  });

  it('frames only an http(s) address with no user part', () => {
    expect(previewUrl(`${SITE}x`)).toBe(`${SITE}x`);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://u:p@shop.example/', 7]) {
      expect(previewUrl(bad)).toBeNull();
    }
  });

  it('draws no button for a page with no preview', () => {
    const { container } = mount(page({ status: 'archived' }));
    expect(container.textContent).toBe('');
  });
});

describe('the preview window', () => {
  it('asks for a draft link, frames it sandboxed and without a Referer, at three sizes', async () => {
    call.mockResolvedValueOnce(link(1));
    mount();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(call).toHaveBeenCalledWith('POST', previewPath(ID), { version: 'draft' }, 'c1');
    expect(previewPath(ID)).toBe(`storefront/admin/pages/${ID}/preview`);
    const iframe = frame()!;
    expect(iframe.getAttribute('src')).toBe(link(1).body.url);
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    for (const size of ['Desktop', 'Tablet', 'Phone']) {
      expect(screen.getByRole('button', { name: size })).toBeTruthy();
    }
    // A change of size keeps the frame: its link is already spent.
    press('Phone');
    expect(frame()).toBe(iframe);
    expect(call).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/works once and for 15 minutes/u)).toBeTruthy();
  });

  it('asks for a new link when the version changes', async () => {
    call.mockResolvedValueOnce(link(1)).mockResolvedValueOnce(link(2, 'published'));
    mount();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    fireEvent.click(screen.getByRole('radio', { name: 'Published' }));
    await waitFor(() => expect(frame()?.getAttribute('src')).toBe(link(2, 'published').body.url));
    expect(call).toHaveBeenLastCalledWith('POST', previewPath(ID), { version: 'published' }, 'c1');
  });

  it('frames only the buyer origin the panel allows; elsewhere Open in new tab only', async () => {
    expect(framesIn(link(1).body.url, 'http://storefront.localhost:3003')).toBe(true);
    expect(framesIn(link(1).body.url, 'https://shop.example')).toBe(false);
    expect(framesIn(link(1).body.url, null)).toBe(false);
    for (const origin of ['https://other-market.example', null]) {
      call.mockResolvedValueOnce(link(1));
      mount(page(), origin);
      press('Preview');
      await waitFor(() => expect(screen.getByText(/cannot show this Market/u)).toBeTruthy());
      expect(frame()).toBeNull();
      expect(screen.getByRole('button', { name: 'Open in new tab' })).toBeTruthy();
      cleanup();
    }
  });

  it('names the one version when there is no choice', async () => {
    call.mockResolvedValueOnce(link(1, 'published'));
    mount(page({ hasDraft: false }));
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(call).toHaveBeenCalledWith('POST', previewPath(ID), { version: 'published' }, 'c1');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Published (no draft changes)')).toBeTruthy();
  });

  it('words each refusal and frames nothing', async () => {
    for (const [answer, text] of [
      [refused('storefront.preview-unavailable', 503), /buyer site address is not set/u],
      [refused('storefront.preview-not-available'), /has no preview yet/u],
      [refused('storefront.page-not-found', 404), /could not be loaded/u],
      [
        { ...link(1), body: { ...link(1).body, url: 'javascript:alert(1)' } },
        /could not be loaded/u,
      ],
    ] as const) {
      call.mockResolvedValueOnce(answer);
      mount();
      press('Preview');
      await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
      expect(frame()).toBeNull();
      cleanup();
    }
  });

  it('sends a signed-out admin to the session-ended page', async () => {
    call.mockResolvedValueOnce(refused('auth.unauthenticated', 401));
    mount();
    press('Preview');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/session-ended'));
  });
});

describe('Open in new tab', () => {
  it('opens the tab at once, cuts the opener, then sends it to a new link', async () => {
    call.mockResolvedValueOnce(link(1)).mockResolvedValueOnce(link(2));
    const replace = vi.fn();
    const tab = { opener: {} as unknown, location: { replace }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    mount();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    await act(async () => {
      press('Open in new tab');
      await Promise.resolve();
    });
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(tab.opener).toBeNull();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(link(2).body.url));
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('says so when the browser blocks the tab, and closes the tab when no link comes', async () => {
    call.mockResolvedValueOnce(link(1));
    vi.spyOn(window, 'open').mockReturnValue(null);
    mount();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    press('Open in new tab');
    expect(await screen.findByText(/Allow pop-ups/u)).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);

    cleanup();
    call
      .mockResolvedValueOnce(link(1))
      .mockResolvedValueOnce(refused('storefront.page-not-found', 404));
    const tab = { opener: {}, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    mount();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    await act(async () => {
      press('Open in new tab');
      await Promise.resolve();
    });
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(tab.location.replace).not.toHaveBeenCalled();
  });
});
