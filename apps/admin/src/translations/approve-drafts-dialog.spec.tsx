// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  toast: { success: vi.fn(), info: vi.fn() },
}));

import { toast } from '@mondapac/ui';
import { callApi } from '../api/client.ts';
import { ApproveDraftsDialog } from './approve-drafts-dialog.tsx';

const call = vi.mocked(callApi);
const onApproved = vi.fn();
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);
const conflict = () =>
  Promise.resolve({ ok: false, failure: { status: 409, code: 'translations.conflict' } } as never);
const sampleOf = (digest: string) => ({
  texts: 312,
  more: false,
  digest,
  sample: [{ key: 'admin-panel.orders.title', english: 'Orders', text: 'سفارش‌ها' }],
});
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');

function open() {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ApproveDraftsDialog
        language={{
          code: 'fa',
          englishName: 'Persian',
          nativeName: 'فارسی',
          direction: 'rtl',
          state: 'draft',
          percent: 0,
        }}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onApproved={onApproved}
      />
    </NextIntlClientProvider>,
  );
}
const chooseOrders = async () =>
  fireEvent.change(await screen.findByLabelText('Area'), { target: { value: 'admin:orders' } });
const approve = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Approve/ });

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  let samples = 0;
  call.mockImplementation((method, path) => {
    if (method === 'POST') return ok({ approved: 312, skipped: 0 });
    if (String(path).includes('ai-draft-parts')) {
      return ok({
        parts: [
          { kind: 'admin', area: 'orders', texts: 312, alone: 4 },
          { kind: 'admin', area: 'tax', texts: 0, alone: 9 },
        ],
      });
    }
    samples += 1;
    return ok(sampleOf(`digest-${samples}`));
  });
});
afterEach(cleanup);

describe('approving the AI drafts of an area together', () => {
  it('needs an area, its sample and the word of the person', async () => {
    open();
    await chooseOrders();
    // An area with nothing to approve together is not offered.
    expect(screen.queryByText(/Tax/)).toBeNull();
    expect(await screen.findByText('سفارش‌ها')).toBeTruthy();
    expect(screen.getByText('A sample of 1 of 312 texts.')).toBeTruthy();
    expect(screen.getByText(/4 more drafts of this area/)).toBeTruthy();
    expect(approve().disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(approve());
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith(true));
    expect(posts()[0]).toEqual([
      'POST',
      'languages/admin/translations/approve-ai-drafts',
      { language: 'fa', kind: 'admin', area: 'orders', digest: 'digest-1' },
      'csrf-1',
    ]);
    expect(toast.success).toHaveBeenCalledWith('312 texts approved');
  });

  it('shows the new sample, unread, when the drafts changed meanwhile', async () => {
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(conflict);
    fireEvent.click(approve());
    expect(await screen.findByText(/Some drafts of this area changed/)).toBeTruthy();
    expect(approve().disabled).toBe(true);
    expect(onApproved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(approve());
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1]?.[2]).toMatchObject({ digest: 'digest-2' });
  });

  it('says that a part may be approved when the approval stops, and reads what is left', async () => {
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, failure: { status: 502, code: 'unknown' } } as never),
    );
    fireEvent.click(approve());
    expect(await screen.findByText(/Some texts may be approved already/)).toBeTruthy();
    expect(onApproved).toHaveBeenCalledWith(false);
    expect(approve().disabled).toBe(true);
  });

  it('offers another try when the sample cannot be read', async () => {
    open();
    await screen.findByLabelText('Area');
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, failure: { status: 503, code: 'unavailable' } } as never),
    );
    await chooseOrders();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('سفارش‌ها')).toBeTruthy();
  });

  it('keeps saying it when the sample of what is left cannot be read at once', async () => {
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, failure: { status: 0, code: 'unavailable' } } as never),
    );
    fireEvent.click(approve());
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(screen.getByText(/Some texts may be approved already/)).toBeTruthy();
  });

  it('says why a refused approval did nothing', async () => {
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, failure: { status: 403, code: 'request.csrf' } } as never),
    );
    fireEvent.click(approve());
    expect(await screen.findByText(/Your session needs a refresh/)).toBeTruthy();
    expect(screen.queryByText(/may be approved already/)).toBeNull();
    expect(onApproved).not.toHaveBeenCalled();
  });

  it('never says that nothing was approved after a stop, and brings each reason to the focus', async () => {
    const refuseWith = (status: number, code: string) => {
      call.mockImplementationOnce(() =>
        Promise.resolve({ ok: false, failure: { status, code } } as never),
      );
    };
    open();
    await chooseOrders();
    const stopped = () =>
      screen.getByText(/Some texts may be approved already/).closest('[tabindex="-1"]');
    for (const [status, code] of [
      [502, 'unknown'],
      [409, 'translations.conflict'],
    ] as const) {
      fireEvent.click(await screen.findByRole('checkbox'));
      approve().focus();
      refuseWith(status, code);
      fireEvent.click(approve());
      expect(await screen.findByText(/Below is a new sample/)).toBeTruthy();
      await waitFor(() => {
        expect(document.activeElement).toBe(stopped());
      });
      expect(screen.queryByText(/nothing was approved/)).toBeNull();
    }
  });

  it('does not speak of approved texts when every one was skipped', async () => {
    vi.mocked(toast.success).mockClear();
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: true, body: { approved: 0, skipped: 3 } } as never),
    );
    fireEvent.click(approve());
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalled();
    });
    expect(toast.success).not.toHaveBeenCalled();
  });
});
