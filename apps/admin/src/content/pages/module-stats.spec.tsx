// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageContent } from './page-content.tsx';
import { BLOCK_STATS_API_PATH } from './module-stats.ts';
import type { PageDetail } from './page-types.ts';
import { BANNER, ID, SHELF_A, SHELF_B, page } from './test-data.ts';

// The views and clicks line of a module row (page editor phase 5): read once for a page that was
// published, only with the stats key, about the live version's modules, and honest when the read
// fails.

const call = vi.mocked(callApi);

/** The published page whose live version holds the banner and the first shelf only. */
const livePage = (): PageDetail => {
  const base = page();
  return {
    ...base,
    published: {
      versionNo: 2,
      placements: {
        hero: base.draft.placements.hero!,
        main: [base.draft.placements.main![0]!],
        bottom: [],
      },
    },
  };
};

function mount(detail: PageDetail, canReadStats = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent
        page={detail}
        canEdit
        canReadStats={canReadStats}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const row = (id: string) => document.querySelector(`[data-placement="${id}"]`)!;
const line = (id: string) => row(id).querySelector('[data-module-stats]');

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('views and clicks on the module rows', () => {
  it('reads the last 30 days of the page once and says them on each live module', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        blocks: [
          { placementId: BANNER, impressions: 1234, clicks: 56 },
          { placementId: SHELF_A, impressions: 10, clicks: 0 },
        ],
      },
    });
    mount(livePage());
    await waitFor(() => expect(line(BANNER)?.textContent).toContain('1,234 views and 56 clicks'));
    expect(line(BANNER)?.textContent).toContain('About');
    expect(line(BANNER)?.textContent).toContain('last 30 days');
    expect(line(SHELF_A)?.textContent).toContain('10 views and 0 clicks');
    // A module the live version does not hold has nothing to count yet.
    expect(line(SHELF_B)?.textContent).toBe('Not live yet, so no views or clicks');
    expect(call).toHaveBeenCalledTimes(1);
    const [method, path] = call.mock.calls[0]!;
    expect(method).toBe('GET');
    expect(path).toMatch(
      new RegExp(`^${BLOCK_STATS_API_PATH}\\?page=${ID}&from=\\d{4}-\\d{2}-\\d{2}&to=`),
    );
    const span = new URLSearchParams(String(path).split('?')[1]);
    const days = (Date.parse(span.get('to')!) - Date.parse(span.get('from')!)) / 86_400_000 + 1;
    expect(days).toBe(30);
  });

  it('says a module with no counts has none', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { blocks: [] } });
    mount(livePage());
    await waitFor(() => expect(line(BANNER)?.textContent).toContain('0 views and 0 clicks'));
  });

  it('says so when the numbers cannot be read, instead of showing zeros', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    mount(livePage());
    await waitFor(() =>
      expect(line(BANNER)?.textContent).toBe('Views and clicks are not available right now'),
    );
  });

  it('asks for nothing without the stats key, or for a page that was never published', () => {
    mount(livePage(), false);
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByText(/views and/)).toBeNull();
    cleanup();
    mount(page());
    expect(call).not.toHaveBeenCalled();
    expect(line(BANNER)).toBeNull();
  });
});
