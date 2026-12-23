// @vitest-environment jsdom
// Preview in the post editor's top bar (blog upgrade PR 4.5): a new tab opened inside the press,
// sent to the one-time buyer-site link the API makes, closed with a message when it cannot be.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  PostPreviewButton,
  previewUrl,
  usePostPreview,
  type PostPreview,
} from './post-preview-button.tsx';

const call = vi.mocked(callApi);
const POST = '0190a000-0000-7000-8000-000000000001';
const LINK = `https://shop.example/blog-preview?token=mbp1_${'a'.repeat(43)}`;

function Harness(props: { version: 'open' | 'live' | null; unsaved: boolean }) {
  const preview: PostPreview = usePostPreview({ postId: POST, csrfToken: 'csrf', ...props });
  return <PostPreviewButton preview={preview} />;
}

function renderButton(props: { version?: 'open' | 'live' | null; unsaved?: boolean } = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness
        version={props.version === undefined ? 'open' : props.version}
        unsaved={props.unsaved ?? false}
      />
      <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
    </NextIntlClientProvider>,
  );
}

function fakeTab() {
  const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  return Object.assign(tab, { open });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  call.mockReset();
});

describe('post preview button', () => {
  it('opens a tab at once and sends it to a new one-time link of the open version', async () => {
    const tab = fakeTab();
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { url: LINK, expiresAt: '', versionState: 'draft', versionNo: 1 },
    });
    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(tab.open).toHaveBeenCalledWith('about:blank', '_blank');
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(LINK));
    expect(tab.opener).toBeNull();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `blog/admin/posts/${POST}/preview`,
      { version: 'open' },
      'csrf',
    );
  });

  it('says the preview shows the last saved text when changes are unsaved', async () => {
    fakeTab();
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { url: LINK, expiresAt: '', versionState: 'draft', versionNo: 1 },
    });
    renderButton({ unsaved: true });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/shows the last saved version/u)).toBeTruthy();
  });

  it('closes the tab and says why when the link cannot be made', async () => {
    const tab = fakeTab();
    call.mockResolvedValue({
      ok: false,
      failure: { status: 503, code: 'blog.preview-unavailable' },
    } as never);
    renderButton({ version: 'live' });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText("Preview is not set up for this Market's site.")).toBeTruthy();
    expect(tab.close).toHaveBeenCalled();
    expect(call.mock.calls[0]![2]).toEqual({ version: 'live' });
  });

  it('says so when the browser blocks the tab, and asks for nothing', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/blocked the new tab/u)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('is not shown for a post with no version, and opens only an http(s) address', () => {
    renderButton({ version: null });
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(previewUrl('javascript:alert(1)')).toBeNull();
    expect(previewUrl('https://user@shop.example/x')).toBeNull();
    expect(previewUrl(LINK)).toBe(LINK);
  });
});
