'use client';

import { Button, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../../api/client.ts';
import { API_BLOG_POSTS } from '../types.ts';

/** The API's answer: a one-time address on the buyer site (15 minutes, one use). */
interface PreviewLink {
  readonly url: string;
  readonly expiresAt: string;
  readonly versionState: string;
  readonly versionNo: number;
}

export const postPreviewPath = (postId: string): string =>
  `${API_BLOG_POSTS}/${encodeURIComponent(postId)}/preview`;

/** Only an address of the buyer site is opened: http(s), with no user part. */
export function previewUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username !== '' || url.password !== '') return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Why a preview could not open, as a `blog.editor.preview` key. */
export function previewFailure(code: string): string {
  if (code === 'blog.preview-unavailable') return 'failed-unavailable';
  if (code === 'blog.preview-not-available') return 'failed-not-available';
  return 'failed-other';
}

/** What the editor's top bar needs for Preview: a button from `sm` up, a menu item on a phone. */
export interface PostPreview {
  /** False when the post has no version to show (nothing saved yet). */
  readonly shown: boolean;
  readonly busy: boolean;
  readonly label: string;
  readonly open: () => void;
}

/**
 * Preview in the post editor's top bar (blog upgrade spec section 6, PR 4.5): a new tab on the buyer
 * site that draws the post's open version (or its live one when nothing is open) with the site's
 * own post page. Each press asks the API for a new one-time link (15 minutes, one use), so a link
 * is never reused. The tab is opened inside the press, so no popup blocker stops it; the address
 * follows. With unsaved changes the preview shows the last saved text, and a note says so.
 */
export function usePostPreview({
  postId,
  version,
  unsaved,
  csrfToken,
}: {
  readonly postId: string;
  /** Which version to show: the open one, or the live one when no version is open. */
  readonly version: 'open' | 'live' | null;
  /** The editor holds changes not saved yet. */
  readonly unsaved: boolean;
  readonly csrfToken: string;
}): PostPreview {
  const t = useTranslations('blog.editor.preview');
  const [busy, setBusy] = useState(false);

  async function open(shown: 'open' | 'live') {
    const tab = window.open('about:blank', '_blank');
    if (tab === null) {
      toast.error(t('blocked'));
      return;
    }
    tab.opener = null;
    setBusy(true);
    const result = await callApi<PreviewLink>(
      'POST',
      postPreviewPath(postId),
      { version: shown },
      csrfToken,
    );
    setBusy(false);
    const url = result.ok ? previewUrl(result.body.url) : null;
    if (url !== null) {
      tab.location.replace(url);
      if (unsaved) toast.info(t('unsaved'));
      return;
    }
    tab.close();
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    toast.error(t(result.ok ? 'failed-other' : previewFailure(result.failure.code)));
  }

  return {
    shown: version !== null,
    busy,
    label: t('open'),
    open: () => {
      if (version !== null && !busy) void open(version);
    },
  };
}

/**
 * The Preview button, from `sm` up. On a phone the top bar has no room for it next to Send for
 * review, so Preview waits in the bar's More actions menu (Reza's review of PR 4.5).
 */
export function PostPreviewButton({ preview }: { readonly preview: PostPreview }) {
  if (!preview.shown) return null;
  return (
    <span className="hidden sm:inline-flex">
      <Button variant="secondary" loading={preview.busy} onClick={preview.open}>
        {preview.label}
      </Button>
    </span>
  );
}
