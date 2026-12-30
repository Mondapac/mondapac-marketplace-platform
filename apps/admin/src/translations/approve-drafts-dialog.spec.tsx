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
import { GuardedCallContext, STEP_UP_CANCELLED, type GuardedCall } from '../step-up/step-up.tsx';
import { ApproveDraftsDialog } from './approve-drafts-dialog.tsx';

const call = vi.mocked(callApi);
const onApproved = vi.fn();
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);
const conflict = () =>
  Promise.resolve({ ok: false, failure: { status: 409, code: 'translations.conflict' } } as never);
const sampleOf = (digest: string) => ({
  texts: 312,
  more: false,
  subjects: { doubt: 9, money: 1200, certificate: 0, delete: 0 },
  twoPeople: 0,
  coded: 0,
  refused: 0,
  digest,
  sample: [
    {
      key: 'admin-panel.orders.title',
      english: 'Orders',
      text: 'سفارش‌ها',
      subjects: ['doubt'],
    },
  ],
});
/** The step-up of the page: it sends the call, and asks for a code when the API wants one. */
let cancelled = false;
const guarded = ((...args: Parameters<typeof callApi>) =>
  cancelled
    ? Promise.resolve({ ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } })
    : callApi(...args)) as GuardedCall;
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');

function open() {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <GuardedCallContext.Provider value={guarded}>
        <ApproveDraftsDialog
          language={{
            code: 'fa',
            englishName: 'Persian',
            nativeName: 'فارسی',
            direction: 'rtl',
            state: 'draft',
            percent: 0,
            humanReview: 0,
          }}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onApproved={onApproved}
        />
      </GuardedCallContext.Provider>
    </NextIntlClientProvider>,
  );
}
const choose = async (value: string) =>
  fireEvent.change(await screen.findByLabelText('What to approve'), { target: { value } });
const chooseOrders = () => choose('admin:orders');
const approve = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Approv/ });
const off = () => approve().disabled || approve().getAttribute('aria-disabled') === 'true';

beforeEach(() => {
  vi.resetAllMocks();
  cancelled = false;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  let samples = 0;
  call.mockImplementation((method, path) => {
    if (method === 'POST') return ok({ approved: 312, waiting: 0, skipped: 0 });
    if (String(path).includes('ai-draft-parts')) {
      return ok({
        parts: [
          { kind: 'admin', area: 'orders', texts: 312 },
          { kind: 'admin', area: 'tax', texts: 9 },
          { kind: 'site', area: 'cart', texts: 40 },
        ],
      });
    }
    samples += 1;
    return ok(sampleOf(`digest-${samples}`));
  });
});
afterEach(cleanup);

describe('approving the AI drafts of an area together', () => {
  it('needs a part, its sample and the word of the person', async () => {
    open();
    await chooseOrders();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose what to approve',
      'Everything in Persian (361 texts)',
      'All of Site (40 texts)',
      'All of Admin panel (321 texts)',
      'Orders (312 texts)',
      'Tax (9 texts)',
    ]);
    expect(await screen.findByText('سفارش‌ها')).toBeTruthy();
    expect(screen.getByText('A sample of 1 of 312 texts.')).toBeTruthy();
    // How many the person approves without reading them, by what they are.
    const included = screen.getByText(/Among these texts:/).parentElement?.textContent;
    expect(included).toContain('9 with a doubt');
    expect(included).toContain('1,200 about money');
    expect(included).not.toContain('certificates');
    expect(screen.getByText('Doubt')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /The others are approved without/ })).toBeTruthy();
    expect(off()).toBe(true);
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

  it('approves the whole language, and tells about codes, a second person and refused drafts', async () => {
    open();
    await screen.findByLabelText('What to approve');
    call.mockImplementationOnce(() =>
      ok({ ...sampleOf('digest-all'), twoPeople: 2, coded: 5, refused: 1 }),
    );
    await choose('all');
    expect(
      await screen.findByText(/2 texts about consent, cookies or the review rules need/),
    ).toBeTruthy();
    expect(screen.getByText(/asked for your two-step code/)).toBeTruthy();
    expect(screen.getByText(/1 draft is left out/)).toBeTruthy();
    expect(call.mock.calls.at(-1)?.[1]).toBe(
      'languages/admin/translations/ai-draft-sample?language=fa',
    );
    fireEvent.click(screen.getByRole('checkbox'));
    // Closing the dialog of the code approves nothing and keeps the sample.
    cancelled = true;
    fireEvent.click(approve());
    await waitFor(() => expect(off()).toBe(false));
    expect(posts()).toHaveLength(0);
    expect(onApproved).not.toHaveBeenCalled();
    cancelled = false;
    call.mockImplementationOnce(() => ok({ approved: 310, waiting: 2, skipped: 0 }));
    fireEvent.click(approve());
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith(true));
    expect(posts()[0]?.[2]).toEqual({ language: 'fa', digest: 'digest-all' });
    expect(toast.info).toHaveBeenCalledWith(
      '2 texts now need a second person. Find them in the view “Needs approval”.',
    );
  });

  it('shows the new sample, unread, when the drafts changed meanwhile', async () => {
    open();
    await chooseOrders();
    fireEvent.click(await screen.findByRole('checkbox'));
    call.mockImplementationOnce(conflict);
    fireEvent.click(approve());
    expect(await screen.findByText(/Some of these drafts changed/)).toBeTruthy();
    expect(off()).toBe(true);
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
    expect(off()).toBe(true);
  });

  it('offers another try when the sample cannot be read', async () => {
    open();
    await screen.findByLabelText('What to approve');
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
      // A lock that another writer held on the way: earlier texts are approved.
      [409, 'conflict.retry'],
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
      Promise.resolve({ ok: true, body: { approved: 0, waiting: 0, skipped: 3 } } as never),
    );
    fireEvent.click(approve());
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalled();
    });
    expect(toast.success).not.toHaveBeenCalled();
  });
});
