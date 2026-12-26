// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SetupHeading } from './heading-focus.tsx';
import { ReviewSubmit } from './review-submit.tsx';
import { SetupHub } from './setup-hub.tsx';
import type { FormDescriptors, MyFile, SubmitDocuments } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode, locale = 'en-AU') => (
  <NextIntlClientProvider locale={locale} messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const file: MyFile = {
  version: 3,
  status: 'ready-to-submit',
  submission: null,
  latestWithdrawal: null,
  draftComplete: true,
  missing: [],
  general: {
    storeName: 'Noor Grocers',
    businessName: 'Noor Pty Ltd',
    phone: '0400 000 000',
    contactEmail: null,
  },
  address: { line1: '1 Queen St', suburb: 'Brisbane', postcode: '4000' },
  registeredAddress: null,
  serviceArea: { code: 'AU-BNE', sellerOnboardingEnabled: true },
  outsideServiceArea: false,
  timezone: {
    operatingTimezone: 'Australia/Brisbane',
    timezoneSource: 'address',
    addressTimezone: 'Australia/Brisbane',
  },
  slug: 'noor-grocers',
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: true, effectiveFrom: '2024-07-01' },
  registerResult: 'matched',
  zoneOptions: [],
};
const descriptors = {
  address: {
    fields: [
      { key: 'line1', labelKey: 'sellers.address.line1', required: true, maxLength: 100 },
      { key: 'suburb', labelKey: 'sellers.address.suburb', required: true, maxLength: 100 },
      { key: 'postcode', labelKey: 'sellers.address.postcode', required: true, maxLength: 4 },
    ],
  },
  identifier: { scheme: 'abn', labelKey: 'sellers.business-identifier.abn', required: false },
} as unknown as FormDescriptors;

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

const documents: SubmitDocuments = {
  sellerTerms: {
    versionNo: 4,
    publishedAt: '2026-10-01T00:00:00Z',
    blocks: [
      { type: 'heading', level: 2, text: 'Selling on the shop' },
      {
        type: 'paragraph',
        spans: [
          { text: 'Read the', href: null },
          { text: 'guidelines', href: 'https://shop.example/sell/guidelines' },
          { text: '.', href: null },
        ],
      },
    ],
  },
  licenceStatement: { versionNo: 1, text: 'I have the licences my business needs.' },
  detailsStatement: { versionNo: 2, text: 'These details are true.' },
};

const page = (f: MyFile, shown: SubmitDocuments | null = documents) =>
  wrap(<ReviewSubmit file={f} descriptors={descriptors} csrfToken="csrf-1" documents={shown} />);
const review = (f: MyFile, shown?: SubmitDocuments | null) => render(page(f, shown));
const boxes = () => screen.getAllByRole<HTMLInputElement>('checkbox');
const tickAll = () => boxes().forEach((box) => fireEvent.click(box));

describe('review and submit (S6)', () => {
  it('lists the saved values and submits once, then returns to the account page', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    review(file);
    expect(screen.getByText('1 Queen St, Brisbane, 4000')).toBeTruthy();
    expect(screen.getByText('Registered since 1 July 2024')).toBeTruthy();
    expect(screen.getByText('Brisbane time')).toBeTruthy();
    // In the groups of the steps that ask for them.
    expect(screen.getAllByRole('heading', { level: 2 }).map((title) => title.textContent)).toEqual([
      'Your business',
      'Your store',
      'Where you work',
      'Before you send',
    ]);
    expect(screen.queryByText('Contact email')).toBeNull();
    tickAll();
    const button = screen.getByRole('button', { name: 'Send for review' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup'));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/my-file/submit',
      { sellerTerms: 4, licenceStatement: 1, detailsStatement: 2 },
      'csrf-1',
    );

    // The account page takes its place: its heading has the focus, not the empty body.
    cleanup();
    render(wrap(<SetupHeading title="Your seller account" />));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('starts with three empty boxes and sends nothing until all are ticked', () => {
    review(file);
    expect(boxes().map((box) => box.checked)).toEqual([false, false, false]);
    expect(screen.getByLabelText('I agree to the Seller terms')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('I agree to the Seller terms'));
    fireEvent.click(screen.getByLabelText('These details are true.'));
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));

    expect(call).not.toHaveBeenCalled();
    const left = screen.getByLabelText('I have the licences my business needs.');
    expect(document.activeElement).toBe(left);
    expect(left.getAttribute('aria-invalid')).toBe('true');
    // A new text, so the status is read out, and the empty box says why it is wrong.
    const reason = screen.getByText(
      "You haven't ticked every box. Tick all three to send your application.",
    );
    expect(reason.getAttribute('role')).toBe('status');
    expect(left.getAttribute('aria-describedby')).toBe(reason.id);
  });

  it('shows the whole text of the terms, with the version, beside the box', () => {
    review(file);
    fireEvent.click(screen.getByRole('button', { name: 'Read the Seller terms' }));
    expect(screen.getByRole('heading', { name: 'Selling on the shop' })).toBeTruthy();
    // The focus starts at the top of the text, not at its first link.
    expect(document.activeElement).toBe(screen.getByText('Version 4, published 1 Oct 2026'));
    expect(screen.getByRole('link', { name: 'guidelines' }).getAttribute('href')).toBe(
      'https://shop.example/sell/guidelines',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('heading', { name: 'Selling on the shop' })).toBeNull();
    // Reading is not agreeing.
    expect(boxes()[0]!.checked).toBe(false);
  });

  it('says in another language than English that the texts are in English only', () => {
    const page = (
      <ReviewSubmit file={file} descriptors={descriptors} csrfToken="t" documents={documents} />
    );
    const { unmount } = render(wrap(page));
    expect(screen.queryByText(/in English only/)).toBeNull();
    unmount();
    render(wrap(page, 'fa-AU'));
    expect(
      screen.getByText('The Seller terms and the statements below are available in English only.'),
    ).toBeTruthy();
    // The API's English statement is one island on a right-to-left page.
    expect(screen.getByText(`\u2068${documents.licenceStatement.text}\u2069`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read the Seller terms' }));
    expect(screen.getByText(/The Seller terms are available in English only\./)).toBeTruthy();
  });

  it('shows the new version with empty boxes when the terms changed meanwhile', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'terms.outdated' } });
    const view = review(file);
    tickAll();
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(await screen.findByText(/We updated the terms/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    expect(boxes().map((box) => box.checked)).toEqual([false, false, false]);

    view.rerender(
      page(file, { ...documents, sellerTerms: { ...documents.sellerTerms, versionNo: 5 } }),
    );
    expect(screen.getByText(/We updated the terms/)).toBeTruthy();
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    tickAll();
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]![2]).toEqual({
      sellerTerms: 5,
      licenceStatement: 1,
      detailsStatement: 2,
    });
  });

  it('empties the box of a text that changed under it', () => {
    const view = review(file);
    tickAll();
    view.rerender(
      page(file, { ...documents, sellerTerms: { ...documents.sellerTerms, versionNo: 5 } }),
    );
    expect(boxes().map((box) => box.checked)).toEqual([false, true, true]);
  });

  it('has no button to submit while the terms cannot be shown, and says why', () => {
    review(file, null);
    expect(screen.getByText(/the Seller terms aren't available/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('disables submit and names what is missing', () => {
    review({ ...file, draftComplete: false, missing: ['slug'], slug: null });
    expect(screen.getByText('Missing')).toBeTruthy();
    expect(screen.getByText('Finish 1 item first.')).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send for review' }).disabled,
    ).toBe(true);
  });

  it('marks the GST answer missing, and shows a no', () => {
    review({
      ...file,
      draftComplete: false,
      missing: ['taxRegistration'],
      taxRegistration: null,
    });
    expect(screen.getByText('Missing')).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send for review' }).disabled,
    ).toBe(true);
    cleanup();
    review({ ...file, taxRegistration: { registered: false, effectiveFrom: null } });
    expect(screen.getByText('Not registered')).toBeTruthy();
  });

  it('blocks an address outside the service area and a register mismatch', () => {
    review({ ...file, outsideServiceArea: true, registerResult: 'not-matched' });
    expect(screen.getAllByText('Blocked')).toHaveLength(2);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send for review' }).disabled,
    ).toBe(true);
  });

  it('says "Send again" after changes were needed, and has no button while waiting', () => {
    review({ ...file, status: 'changes-needed' });
    expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
    cleanup();
    review({ ...file, status: 'awaiting-review' });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    // Opened from "See what you sent": it does not read as a step still to do.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('What you sent us');
    expect(screen.queryByText('Before you send')).toBeNull();
    // The only way back on a phone, which has no list of steps here.
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('/account-setup');
  });

  it('has no submit button once no re-application is left, and the account page says so', () => {
    review({ ...file, status: 'not-approved' });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    cleanup();
    render(wrap(<SetupHub file={{ ...file, status: 'not-approved' }} csrfToken="csrf-1" />));
    expect(screen.getByText('Not approved')).toBeTruthy();
    expect(screen.getByText('Your application was not approved')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Check and send|Continue/ })).toBeNull();
  });

  it('lets a rejected seller apply again whichever of the two statuses it reads', () => {
    for (const status of ['changes-needed', 'not-approved'] as const) {
      const rejected = { ...file, status, mayApplyAgain: true };
      review(rejected);
      expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
      cleanup();
      render(wrap(<SetupHub file={rejected} csrfToken="csrf-1" />));
      expect(screen.getByText('Not approved')).toBeTruthy();
      expect(screen.getByText('Your application was not approved')).toBeTruthy();
      expect(screen.getByText('Update your details and send them again.')).toBeTruthy();
      expect(screen.queryByText(/used all your new applications/)).toBeNull();
      cleanup();
    }
    review({ ...file, status: 'not-approved', mayApplyAgain: false });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('asks a seller whose reviewer wants changes to submit again, not as a refusal', () => {
    const asked = { ...file, status: 'changes-needed' as const, mayApplyAgain: null };
    review(asked);
    expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
    cleanup();
    render(wrap(<SetupHub file={asked} csrfToken="csrf-1" />));
    expect(screen.getByText('Changes needed')).toBeTruthy();
    expect(screen.getByText('Your application needs changes')).toBeTruthy();
    expect(screen.queryByText('Not approved')).toBeNull();
  });

  it('tells a rejected seller at the limit that it cannot apply again', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'seller-access.reapply-limit' },
    });
    review({ ...file, status: 'changes-needed' });
    tickAll();
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(await screen.findByText(/reached the limit for new applications/)).toBeTruthy();
  });

  it('shows the reason when the file is incomplete and reloads', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 422, code: 'file.incomplete' } });
    review(file);
    tickAll();
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(await screen.findByText(/Some required details are missing/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });
});

describe('S1 while waiting and after a withdrawal', () => {
  it('shows the status, the submitted time and withdraws after a confirm', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { version: 4 } });
    render(
      wrap(
        <SetupHub
          file={{
            ...file,
            status: 'awaiting-review',
            submission: { revisionNo: 1, submittedAt: '2026-10-08T23:30:00Z' },
          }}
          csrfToken="csrf-1"
        />,
      ),
    );
    expect(screen.getByText("We're reviewing your application")).toBeTruthy();
    expect(screen.getByText(/Sent on 9 Oct 2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw application' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Withdraw application' })[1]!);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('POST', 'sellers/my-file/withdraw', {}, 'csrf-1'),
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it('says by which day it is answered, in the zone of the store, and says sorry when late', () => {
    // 23:59:59 on Tuesday 29 December in Brisbane.
    const waiting = (submission: Partial<NonNullable<MyFile['submission']>>) => {
      cleanup();
      render(
        wrap(
          <SetupHub
            file={{
              ...file,
              status: 'awaiting-review',
              submission: { revisionNo: 1, submittedAt: '2026-12-24T02:00:00Z', ...submission },
            }}
            csrfToken="csrf-1"
          />,
        ),
      );
    };
    waiting({ reviewDueAt: '2026-12-29T13:59:59Z', reviewLate: false });
    expect(screen.getByText("We'll answer by Tuesday 29 December (Brisbane time).")).toBeTruthy();
    waiting({ reviewDueAt: '2026-12-29T13:59:59Z', reviewLate: true });
    expect(screen.getByText("This is taking longer than we said. We're sorry.")).toBeTruthy();
    expect(screen.queryByText(/We'll answer by/)).toBeNull();
    // No time was promised, or an older API does not say it.
    for (const none of [{ reviewDueAt: null, reviewLate: false }, {}]) {
      waiting(none);
      expect(screen.queryByText(/We'll answer by|taking longer/)).toBeNull();
      expect(screen.getByText(/Sent on/)).toBeTruthy();
    }
  });

  it('says who withdrew and when, and offers the submit step again', () => {
    render(
      wrap(
        <SetupHub
          file={{
            ...file,
            latestWithdrawal: { cause: 'edited', byKind: 'admin', at: '2026-10-08T23:30:00Z' },
          }}
          csrfToken="t"
        />,
      ),
    );
    expect(screen.getByText(/withdrawn on 9 Oct 2026 because Mondapac edited/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Check and send/ }).getAttribute('href')).toBe(
      '/account-setup/review',
    );
  });
});

describe('refusals', () => {
  const refuse = async (failure: { status: number; code: string }) => {
    call.mockResolvedValue({ ok: false, failure });
    review(file);
    tickAll();
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
  };

  it.each([
    ['address.outside-service-area', /We're not in your area yet\. We've saved/],
    ['identifier.not-matched', /couldn't match this number/],
    ['lookup.limit', /changed this number too many times/],
    ['slug.taken', /taken before you sent your application/],
    ['request.throttled', /Too many tries/],
  ])('says why for %s', async (code, text) => {
    await refuse({ status: 409, code });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('reloads quietly when the page was out of date', async () => {
    await refuse({ status: 409, code: 'file.already-submitted' });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it('goes to the signed-out page on a 401', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    await refuse({ status: 401, code: 'session.invalid' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });

  it('shows no submit button for a status without words yet', () => {
    review({ ...file, status: 'suspended' });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('keeps the withdraw dialog open and says why when it fails', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 429, code: 'request.throttled' } });
    render(
      wrap(
        <SetupHub
          file={{
            ...file,
            status: 'awaiting-review',
            submission: { revisionNo: 1, submittedAt: '2026-10-08T23:30:00Z' },
          }}
          csrfToken="csrf-1"
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw application' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Withdraw application' })[1]!);
    expect(await screen.findByText(/Too many tries/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('words a seller withdrawal and a refused re-apply differently', () => {
    render(
      wrap(
        <SetupHub
          file={{
            ...file,
            latestWithdrawal: { cause: 'cancelled', byKind: 'seller', at: '2026-10-08T23:30:00Z' },
          }}
          csrfToken="t"
        />,
      ),
    );
    expect(screen.getByText(/You withdrew your application on 9 Oct 2026/)).toBeTruthy();
    cleanup();
    render(
      wrap(
        <SetupHub
          file={{
            ...file,
            latestWithdrawal: {
              cause: 'reapply-refused',
              byKind: 'admin',
              at: '2026-10-08T23:30:00Z',
            },
          }}
          csrfToken="t"
        />,
      ),
    );
    expect(screen.getByText(/withdrawn on 9 Oct 2026\. Contact us/)).toBeTruthy();
  });

  it('shows the chosen activities with a Change link (BUG-038)', () => {
    render(
      wrap(
        <ReviewSubmit
          file={file}
          descriptors={descriptors}
          csrfToken="csrf-1"
          activities={{ main: 'Grocery', extras: ['Butcher', 'Bakery'] }}
        />,
      ),
    );
    expect(screen.getAllByText('What you mainly sell').length).toBeGreaterThan(0);
    expect(screen.getByText('Grocery')).toBeTruthy();
    expect(screen.getByText('Butcher, Bakery')).toBeTruthy();
    const edit = screen.getAllByRole('link', { name: /Change.*you (mainly )?sell/ });
    expect(edit.every((a) => a.getAttribute('href') === '/account-setup/store')).toBe(true);
  });

  it('shows no activity rows when they could not be loaded', () => {
    review(file);
    expect(screen.queryAllByText('What you mainly sell')).toHaveLength(0);
  });

  it.each([null, { main: null, extras: [] }])(
    'marks the activity missing and turns submit off, loaded or not (%j)',
    (activities) => {
      const f: MyFile = { ...file, status: 'details-incomplete', missing: ['activity'] };
      render(
        wrap(
          <ReviewSubmit
            file={f}
            descriptors={descriptors}
            csrfToken="csrf-1"
            activities={activities}
          />,
        ),
      );
      expect(screen.getByText('Missing')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Finish 1 item first.' }).getAttribute('href')).toBe(
        '/account-setup/store',
      );
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Send for review' }).disabled,
      ).toBe(true);
    },
  );
});
