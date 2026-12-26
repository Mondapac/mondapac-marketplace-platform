// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type * as infoPageSource from '../src/storefront/info-page-source.ts';
import type { InfoRead } from '../src/storefront/info-page-source.ts';

// The /review-policy route: the page an admin published in Content › Pages when there is one,
// the approved built-in text until then (never "coming soon"), and "didn't load" on a failed read.

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
  getLocale: () => Promise.resolve('en'),
}));

const read = vi.fn<() => Promise<InfoRead>>();
vi.mock('../src/storefront/info-page-source.ts', async (original) => ({
  ...(await original<typeof infoPageSource>()),
  loadInfoPage: (key: string) => {
    expect(key).toBe('review-policy');
    return read();
  },
}));

const { default: ReviewPolicyPage } = await import('../app/(shop)/review-policy/page.tsx');

beforeEach(() => read.mockReset());
afterEach(cleanup);

describe('the review policy route', () => {
  it('shows the approved built-in text, with real links, until an admin publishes the page', async () => {
    read.mockResolvedValue({ kind: 'none' });
    render(await ReviewPolicyPage());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review policy');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(13);
    expect(screen.getByRole('heading', { name: 'We do not hide honest reviews' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(screen.getByRole('link', { name: 'Contact us' }).getAttribute('href')).toBe(
      '/help/contact',
    );
    expect(screen.queryByText(/coming soon/iu)).toBeNull();
  });

  it('shows the published page instead once there is one', async () => {
    read.mockResolvedValue({
      kind: 'page',
      page: {
        versionNo: 1,
        publishedAt: '2026-12-08T01:00:00Z',
        sections: [
          {
            kind: 'text',
            id: 'm1',
            blocks: [{ type: 'paragraph', spans: [{ text: 'Edited in the admin panel.' }] }],
          },
        ],
        faq: null,
      },
    });
    render(await ReviewPolicyPage());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review policy');
    expect(screen.getByText('Edited in the admin panel.')).toBeTruthy();
    expect(screen.getByText('Last updated Dec 8, 2026')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'We do not hide honest reviews' })).toBeNull();
  });

  it('says the page did not load when the read fails', async () => {
    read.mockResolvedValue({ kind: 'failed' });
    render(await ReviewPolicyPage());
    expect(screen.getByRole('alert').textContent).toContain("This page didn't load.");
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe(
      '/review-policy',
    );
  });
});
