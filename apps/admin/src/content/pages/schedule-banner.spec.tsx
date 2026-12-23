// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { PageDetail, PageSchedule } from './page-types.ts';
import { ScheduleBanner } from './schedule-banner.tsx';
import { ID, page } from './test-data.ts';

const call = vi.mocked(callApi);
const SCHEDULE = '01990000-0000-7000-8000-0000000000f1';

const schedule = (over: Partial<PageSchedule> = {}): PageSchedule => ({
  id: SCHEDULE,
  state: 'scheduled',
  publishAt: '2026-12-24T23:00:00Z',
  revertAt: null,
  timeZone: 'Australia/Brisbane',
  publishAtLocal: '2026-12-25T09:00',
  revertAtLocal: null,
  versionNo: 3,
  draftChangedSince: false,
  showcaseIds: [],
  createdAt: '2026-12-23T00:00:00Z',
  ...over,
});

function mount(detail: PageDetail, canCancel = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ScheduleBanner page={detail} canCancel={canCancel} csrfToken="c1" />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the schedule banner (page editor 4.1)', () => {
  it('shows nothing for a page with no schedule', () => {
    const { container } = mount(page({ schedule: null }));
    expect(container.textContent).toBe('');
  });

  it('says when the frozen draft goes live, and that later draft changes are not in it', () => {
    mount(page({ schedule: schedule({ draftChangedSince: true }) }));
    expect(screen.getByText(/Scheduled: draft v3 goes live on/)).toBeTruthy();
    // With the year: a return can fall in the next year.
    expect(screen.getByText(/25 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/those changes are not part of it/)).toBeTruthy();
  });

  it('names the return of a schedule that has published, and offers no cancel without the key', () => {
    mount(
      page({
        schedule: schedule({
          state: 'live',
          revertAt: '2026-12-26T23:00:00Z',
          revertAtLocal: '2026-12-27T09:00',
        }),
      }),
      false,
    );
    expect(screen.getByText(/The earlier version comes back on/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('cancels after asking, then reads the page again', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: page() });
    mount(page({ schedule: schedule() }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule' }));
    expect(call).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { hidden: true });
    const confirm = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Cancel schedule',
    )!;
    fireEvent.click(confirm);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'DELETE',
      `storefront/admin/pages/${ID}/schedules/${SCHEDULE}`,
      undefined,
      'c1',
    );
    await expectToast('Schedule cancelled.', 'success');
  });
});
