// @vitest-environment jsdom
import { NavBadgeProvider, useNavBadges } from '@mondapac/ui';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BLOG_BADGE_PATH, BlogNavBadge, needsMyReviewOf, refreshBlogBadge } from './nav-badge.tsx';

// The count beside Blog in the menu (blog upgrade PR 1.3): the list's own Needs my review count,
// read only for a role that may review; a failed read or a zero shows nothing.

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });

function Show() {
  const badge = useNavBadges()['blog'];
  return (
    <output>{badge === undefined ? 'none' : `${badge.count}|${badge.tone}|${badge.label}`}</output>
  );
}

function mount(enabled: boolean) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NavBadgeProvider>
        <BlogNavBadge enabled={enabled} />
        <Show />
      </NavBadgeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('BlogNavBadge', () => {
  it('never calls the API without the review key', () => {
    mount(false);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('none');
  });

  it('shows the Needs my review count of the posts list', async () => {
    call.mockResolvedValue(ok({ items: [], counts: { all: 9, 'needs-my-review': 2 } }));
    mount(true);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('2|info|2 posts wait for your review'),
    );
    expect(call).toHaveBeenCalledWith('GET', BLOG_BADGE_PATH);
    expect(BLOG_BADGE_PATH).toBe('blog/admin/posts?view=needs-my-review&limit=1');
  });

  it('shows nothing for zero, a failed read or an answer without the count', async () => {
    call.mockResolvedValue(ok({ counts: { 'needs-my-review': 0 } }));
    mount(true);
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(screen.getByRole('status').textContent).toBe('none');
    expect(needsMyReviewOf({ counts: { all: 3 } })).toBeNull();
    expect(needsMyReviewOf({ counts: { 'needs-my-review': -1 } })).toBeNull();
    expect(needsMyReviewOf(null)).toBeNull();
    expect(needsMyReviewOf({ counts: { 'needs-my-review': 4 } })).toBe(4);
  });

  it('reads the count again at once after a review decision', async () => {
    call.mockResolvedValue(ok({ counts: { 'needs-my-review': 2 } }));
    mount(true);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^2\|/));
    call.mockResolvedValue(ok({ counts: { 'needs-my-review': 1 } }));
    refreshBlogBadge();
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^1\|/));
    expect(call).toHaveBeenCalledTimes(2);
  });
});
