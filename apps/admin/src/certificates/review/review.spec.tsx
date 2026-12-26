// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { relay } from '../../server/bff.ts';
import type { PanelConfig } from '../../server/config.ts';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { reviewProblemOf } from './errors.ts';
import { pickReviewPage } from './pick.ts';
import { ReviewView } from './review-view.tsx';
import type { ReviewPage } from './types.ts';

const call = vi.mocked(callApi);
const CERT = '0190a000-0000-7000-8000-0000000000c1';
const SUB = '0190a000-0000-7000-8000-0000000000d1';
const CHANNEL = '0190a000-0000-7000-8000-0000000000f1';
const page = (over: Partial<ReviewPage> = {}): ReviewPage => ({
  certificate: {
    certificateId: CERT,
    sellerId: '0190a000-0000-7000-8000-00000000abcd',
    typeCode: 'halal',
    status: 'awaiting-review',
    version: 4,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  submission: {
    submissionId: SUB,
    submissionNo: 2,
    kind: 'resubmission',
    pending: true,
    verificationMode: 'THIRD_PARTY_DOCUMENT',
    requiresDocument: true,
    requiresExpiry: true,
    issuer: { issuerId: 'i1', displayName: 'Halal Authority', state: 'active' },
    certificateNumber: 'HC-123',
    issueDate: '2026-01-01',
    expiryDate: '2027-01-01',
    selfDeclared: null,
    selfDeclarationNote: null,
    submittedZone: 'Australia/Brisbane',
    submittedAt: '2026-11-09T01:00:00.000Z',
  },
  documents: [{ position: 0, mediaType: 'application/pdf', byteSize: 1258291, pageCount: 2 }],
  checks: [
    { code: 'legibility-language', required: true, result: null, recordedAt: null },
    { code: 'tampering', required: false, result: 'done', recordedAt: '2026-11-09T02:00:00.000Z' },
  ],
  scope: null,
  confirmation: null,
  reasons: {
    'changes-requested': [{ code: 'unreadable', check: null, nextStep: 'upload-clearer-file' }],
    declined: [
      { code: 'holder-name-mismatch', check: 'holder-name', nextStep: 'check-holder-name' },
    ],
  },
  duplicateHints: [],
  business: { status: 'ok', businessName: 'Acme Pty Ltd', storeName: 'Acme Store' },
  history: [],
  decision: null,
  ...over,
});
const ready: Partial<ReviewPage> = {
  checks: [{ code: 'tampering', required: true, result: 'done', recordedAt: 'x' }],
  scope: { location: 'Brisbane', scope: 'Beef', recordedAt: 'x' },
};
const view = (p: ReviewPage, canReview = true, canDecide = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ReviewView
        page={p}
        typeName="Halal"
        canReview={canReview}
        canDecide={canDecide}
        csrfToken="t"
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('review page', () => {
  it('shows the submission, the documents without a file name, and the seller fallback', () => {
    view(page({ business: { status: 'not-found' } }));
    expect(screen.getByText('HC-123')).toBeTruthy();
    expect(screen.getByText('File 1 · PDF · 2 pages · 1.2 MB')).toBeTruthy();
    expect(screen.getByText(/Not yet approved/)).toBeTruthy();
    expect(screen.getByText("The seller's business details were not found.")).toBeTruthy();
  });

  it('offers a download for a file with an id, through the certificate path', () => {
    view(
      page({
        documents: [
          { documentId: SUB, position: 0, mediaType: 'application/pdf', byteSize: 1, pageCount: 1 },
        ],
      }),
    );
    expect(screen.getByRole('button', { name: 'Download file 1' })).toBeTruthy();
  });

  it('names the missing required checks as text and keeps Approve from opening', () => {
    view(page());
    expect(screen.getByText('Record 1 required check first.')).toBeTruthy();
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(approve);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('records a check with the submission it saw', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    view(page());
    fireEvent.click(screen.getAllByLabelText('Done')[0]!);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `certification/admin/seller-certificates/${CERT}/checks`,
      { submissionId: SUB, checkCode: 'legibility-language', result: 'done' },
      't',
    );
  });

  it('records the location and scope, both required', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    view(page());
    fireEvent.click(screen.getByRole('button', { name: 'Save location and scope' }));
    expect(screen.getAllByText('This is required.')).toHaveLength(2);
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: ' Brisbane ' } });
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'Beef' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location and scope' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[2]).toEqual({
      submissionId: SUB,
      location: 'Brisbane',
      scope: 'Beef',
    });
  });

  const withChannels = (
    over: Partial<ReviewPage> = {},
    submission: Partial<ReviewPage['submission']> = {},
  ) =>
    page({
      ...over,
      submission: {
        ...page().submission,
        issuer: {
          issuerId: 'i1',
          displayName: 'Halal Authority',
          state: 'active',
          channels: [{ channelId: CHANNEL, kind: 'phone', value: '+61 7 0000 0000' }],
        },
        ...submission,
      },
    });

  it('records an issuer confirmation with the chosen channel and both ticks, then reloads', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} });
    // Through the copy the page makes: without the contacts there the form never shows.
    view(pickReviewPage(withChannels()));
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Record confirmation' }));
    save();
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText(/Tick both/)).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Phone: +61 7 0000 0000' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Contact used/), { target: { value: CHANNEL } });
    fireEvent.change(screen.getByLabelText(/Date of the confirmation/), {
      target: { value: '2026-11-10' },
    });
    fireEvent.change(screen.getByLabelText(/Issuer reference/), { target: { value: ' REF-9 ' } });
    fireEvent.click(screen.getByLabelText('The certificate number is genuine'));
    save();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("The holder is the seller's business"));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[1]).toContain(`${CERT}/issuer-confirmation`);
    expect(call.mock.calls[0]?.[2]).toEqual({
      submissionId: SUB,
      channelId: CHANNEL,
      confirmedOn: '2026-11-10',
      reference: 'REF-9',
      confirmsNumber: true,
      confirmsHolder: true,
    });
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('says why there is no confirmation form when the issuer has no registered contact', () => {
    const none = { ...withChannels().submission.issuer!, channels: [] };
    view(withChannels({}, { issuer: none }));
    expect(screen.getByText(/Halal Authority has no registered contact/)).toBeTruthy();
    expect(screen.getByRole('link', { name: "issuer's page" }).getAttribute('href')).toBe(
      '/certificates/issuers/i1',
    );
    expect(screen.queryByRole('button', { name: 'Record confirmation' })).toBeNull();
    cleanup();
    view(withChannels({}, { issuer: { ...none, state: 'derecognised' } }));
    expect(screen.getByText(/is derecognised and has no registered contact/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: "issuer's page" })).toBeNull();
  });

  it('copies the contacts of the issuer but not the other data of the answer', () => {
    const full = withChannels({
      confirmation: { confirmedOn: '2026-11-10', recordedAt: '2026-11-10T01:00:00.000Z' },
    });
    const answer = {
      ...full,
      submissions: [{ certificateNumber: 'SECRET-OTHER' }],
      confirmation: { ...full.confirmation, reference: 'SECRET-REF' },
      business: { ...full.business, operatingAddress: 'SECRET-ADDRESS' },
      submission: {
        ...full.submission,
        issuer: {
          ...full.submission.issuer,
          channels: [
            { channelId: CHANNEL, kind: 'phone', value: '+61 7 0000 0000', note: 'SECRET-NOTE' },
          ],
        },
      },
    } as unknown as ReviewPage;
    const picked = pickReviewPage(answer);
    expect(picked.submission.issuer?.channels).toEqual([
      { channelId: CHANNEL, kind: 'phone', value: '+61 7 0000 0000' },
    ]);
    expect(JSON.stringify(picked)).not.toContain('SECRET');
  });

  it('words the refusals of a confirmation and does not reload', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'confirmation.exists', details: undefined },
    } as never);
    view(withChannels());
    fireEvent.change(screen.getByLabelText(/Contact used/), { target: { value: CHANNEL } });
    fireEvent.change(screen.getByLabelText(/Date of the confirmation/), {
      target: { value: '2026-11-10' },
    });
    fireEvent.change(screen.getByLabelText(/Issuer reference/), { target: { value: 'R' } });
    fireEvent.click(screen.getByLabelText('The certificate number is genuine'));
    fireEvent.click(screen.getByLabelText("The holder is the seller's business"));
    fireEvent.click(screen.getByRole('button', { name: 'Record confirmation' }));
    await screen.findByText('This submission already has a confirmation. Reload the page.');
    expect(reload).not.toHaveBeenCalled();
  });

  it('offers the confirmation only where it can be recorded', () => {
    // No channel registered, already confirmed, no review permission: no form.
    view(page());
    expect(screen.queryByRole('button', { name: 'Record confirmation' })).toBeNull();
    cleanup();
    view(withChannels({ confirmation: { confirmedOn: '2026-11-10', recordedAt: 'x' } }));
    expect(screen.queryByRole('button', { name: 'Record confirmation' })).toBeNull();
    cleanup();
    view(withChannels(), false);
    expect(screen.queryByRole('button', { name: 'Record confirmation' })).toBeNull();
    cleanup();
    // A declined submission of a record that is not approved cannot take one.
    view(withChannels({}, { pending: false }));
    expect(screen.queryByRole('button', { name: 'Record confirmation' })).toBeNull();
    cleanup();
    // An approved record takes a late one.
    view(
      withChannels(
        { certificate: { ...page().certificate, status: 'approved' } },
        { pending: false },
      ),
    );
    expect(screen.getByRole('button', { name: 'Record confirmation' })).toBeTruthy();
  });

  it('approves with the record version read and goes back to the queue', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    view(page({ ...ready }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve certificate' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `certification/admin/seller-certificates/${CERT}/approve`,
      { submissionId: SUB, version: 4 },
      't',
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/certificates?decided=approve'));
    vi.unstubAllGlobals();
  });

  it('needs a prepared reason to request changes and sends it with the note', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    view(page());
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Request changes' }).at(-1)!);
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Prepared reason/), { target: { value: 'unreadable' } });
    fireEvent.change(screen.getByLabelText(/Note for the seller/), {
      target: { value: ' Retake ' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Request changes' }).at(-1)!);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[1]).toBe(
      `certification/admin/seller-certificates/${CERT}/request-changes`,
    );
    expect(call.mock.calls[0]?.[2]).toEqual({
      submissionId: SUB,
      version: 4,
      reasonCode: 'unreadable',
      reasonText: 'Retake',
    });
  });

  it('shows a refused decision as text and offers Reload when the record changed', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    view(page({ ...ready }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve certificate' }));
    expect(await screen.findByText(/changed while you reviewed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
  });

  it('gives a review-only role no decision buttons and no checks to record', () => {
    view(page(), true, false);
    expect(screen.getByText("Your role can't decide certificates.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows a decided or withdrawn submission read-only', () => {
    view(page({ submission: { ...page().submission, pending: false } }));
    expect(screen.getByText(/can no longer be decided/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save location and scope' })).toBeNull();
  });

  it('warns for a closed or derecognised issuer', () => {
    view(
      page({
        submission: {
          ...page().submission,
          issuer: { issuerId: 'i', displayName: 'X', state: 'closed-to-new' },
        },
      }),
    );
    expect(screen.getAllByText(/isn't taking new certificates/).length).toBeGreaterThan(0);
  });

  it('lists a duplicate hint with the opening recorded', () => {
    view(page({ duplicateHints: [{ kind: 'number', certificateId: CERT, storeName: null }] }));
    expect(
      screen
        .getByRole('link', { name: /Same certificate number as another seller/ })
        .getAttribute('href'),
    ).toBe(`/certificates/${CERT}?reason=duplicate-hint`);
  });
});

describe('review page: what blocks Approve, decline, and the dialog rules', () => {
  it('names a missing location and scope, and allows Approve once recorded', () => {
    view(page({ ...ready, scope: null }));
    expect(screen.getByText('Record the location and scope as read first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    cleanup();
    view(page({ ...ready }));
    expect(
      screen.getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it('blocks Approve, as text, for a closed or derecognised issuer; Request changes and Decline stay', () => {
    for (const state of ['closed-to-new', 'derecognised']) {
      view(
        page({
          ...ready,
          submission: { ...page().submission, issuer: { issuerId: 'i', displayName: 'X', state } },
        }),
      );
      expect(screen.getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled')).toBe(
        'true',
      );
      expect(screen.getAllByText(/isn't taking new certificates/).length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Request changes' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy();
      cleanup();
    }
  });

  it('preselects nothing, and Decline lists only the decline reasons with the next step read-only', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    view(page());
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(screen.getByRole('heading', { name: 'Decline submission 2?' })).toBeTruthy();
    expect(screen.getByText(/can't send this certificate again/)).toBeTruthy();
    const reason = screen.getByLabelText<HTMLSelectElement>(/Prepared reason/);
    expect(reason.value).toBe('');
    expect(screen.queryByText(/could not be read/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Decline certificate' }));
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: 'holder-name-mismatch' } });
    expect(
      screen.getByText('What the seller is told to do: The seller checks the holder name.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline certificate' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[1]).toBe(`certification/admin/seller-certificates/${CERT}/decline`);
    expect(call.mock.calls[0]?.[2]).toEqual({
      submissionId: SUB,
      version: 4,
      reasonCode: 'holder-name-mismatch',
    });
  });

  it('words the dialog with a sentence-safe seller when the store has no name yet', () => {
    view(page({ ...ready, business: { status: 'not-found' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getByText(/^The seller can add the Halal badge to offers/)).toBeTruthy();
    expect(screen.queryByText(/^Not yet approved can/)).toBeNull();
  });

  it('request changes offers its own reasons, not the decline ones', () => {
    view(page());
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
    const options = Array.from(
      screen.getByLabelText(/Prepared reason/).querySelectorAll('option'),
    ).map((o) => o.textContent);
    expect(options).toContain(
      'The file could not be read, or it is in a language we cannot review.',
    );
    expect(options.join()).not.toContain('does not match the business');
  });

  it('opens with focus on Cancel and keeps typed text when Escape or a stray click would close it', () => {
    view(page());
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.change(screen.getByLabelText(/Note for the seller/), { target: { value: 'typed' } });
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.getByLabelText(/Note for the seller/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText(/Note for the seller/)).toBeNull();
  });

  it('reloads on a stale answer when asked', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'review.not-current-submission' },
    });
    view(page(ready));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve certificate' }));
    expect(await screen.findByText(/replaced while you reviewed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }));
    expect(reload).toHaveBeenCalled();
  });

  it('does not go back to the queue when a decision is refused', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 422, code: 'review.scope-missing' },
    });
    view(page(ready));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve certificate' }));
    expect(
      await screen.findByText('Record the location and scope as read first.', {
        selector: '[role="alert"] *',
      }),
    ).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows a failed check on its own row and keeps the earlier value', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } });
    view(page());
    const [first] = screen.getAllByLabelText('Done');
    fireEvent.click(first!);
    expect(await screen.findByText(/This result was not saved/)).toBeTruthy();
    expect((screen.getAllByLabelText('Done')[0] as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('Recorded: Done')).toBeTruthy();
  });

  it('words codes: reason, check, status and history in English, never a bare code', () => {
    view(
      page({
        history: [
          {
            fromStatus: null,
            toStatus: 'awaiting-review',
            occurredAt: '2026-11-09T01:00:00Z',
            actorKind: 'seller',
            reasonCode: null,
          },
        ],
      }),
    );
    expect(
      screen.getByText(/The document is readable and in a language we can review/),
    ).toBeTruthy();
    expect(screen.getByText(/Started to Awaiting review, by the seller/)).toBeTruthy();
    expect(screen.queryByText('awaiting-review')).toBeNull();
  });

  it('shows no recordable checks or scope form on a submission that is closed', () => {
    view(page({ submission: { ...page().submission, pending: false } }));
    for (const radio of screen.getAllByRole('radio')) expect(radio.matches(':disabled')).toBe(true);
  });

  it('does not call a hint "Not yet approved" and keeps the store fallback for the header only', () => {
    view(page({ duplicateHints: [{ kind: 'file', certificateId: CERT, storeName: null }] }));
    expect(
      screen.getByRole('link', { name: "Same document file as another seller's certificate." }),
    ).toBeTruthy();
  });
});

const file = (n: number, requirementKey: string | null) => ({
  documentId: `0190a000-0000-7000-8000-0000000000e${n}`,
  // The API counts from 1.
  position: n,
  mediaType: 'application/pdf',
  byteSize: 1048576,
  pageCount: 1,
  requirementKey,
});
const ask = (
  key: string,
  kind: string,
  title: string,
  answer: string | boolean | null = null,
  over = {},
) => ({
  key,
  kind,
  required: true,
  locales: { fa: { title: 'x' }, en: { title } },
  choices: [],
  answered: answer !== null,
  answer,
  ...over,
});
const answered = page({
  submission: {
    ...page().submission,
    requirements: [
      ask('non-halal', 'choice', 'Do you also handle non-halal meat?', 'no', {
        choices: [
          { key: 'yes', labels: { en: 'Yes' } },
          { key: 'no', labels: { en: 'No, never' } },
        ],
      }),
      ask('site', 'short-text', 'Main site', 'North kitchen'),
      ask('hygiene', 'confirmation', 'We follow the hygiene plan', true),
      ask('audit', 'date', 'Last audit', '2026-05-31'),
      ask('lost', 'short-text', 'Supervisor', null, { answered: true }),
      ask('extra', 'short-text', 'Anything else', null, { required: false }),
      ask('suppliers', 'file', 'Supplier list', null, { answered: true }),
    ],
  },
  documents: [file(1, null), file(2, 'suppliers')],
});
const row = (title: string) => screen.getByText(title).closest('dt')!.parentElement!;

describe("the seller's answers", () => {
  it('shows each answer under its question, as the API sent them', () => {
    // Through the same copy the page makes, so a field it drops fails here.
    view(pickReviewPage(answered));
    expect(row('Do you also handle non-halal meat?').textContent).toContain('No, never');
    expect(row('Main site').textContent).toContain('North kitchen');
    expect(row('We follow the hygiene plan').textContent).toContain('Confirmed');
    expect(row('Last audit').textContent).toContain('2026-05-31');
    expect(row('Supervisor').textContent).toContain("This answer can't be opened any more.");
    expect(row('Anything else').textContent).toContain('Not answered');
  });

  it('lists a file with the answer it belongs to, and the certificate alone under Documents', () => {
    view(pickReviewPage(answered));
    expect(within(row('Supplier list')).getByRole('button').textContent).toBe('Download file 1');
    const documents = screen.getByRole('region', { name: 'Documents' });
    expect(
      within(documents)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Download file 2']);
  });

  it('shows a small picture by its type and size, without a page count', () => {
    const picture = { mediaType: 'image/png', byteSize: 49_444, pageCount: null };
    view(pickReviewPage(page({ documents: [{ ...file(1, null), ...picture }] })));
    expect(screen.getByText('File 1 · PNG · 48 KB')).toBeTruthy();
  });

  it("shows the API's in-review status in words", () => {
    view(pickReviewPage(page({ certificate: { ...page().certificate, status: 'in-review' } })));
    expect(screen.queryByText('in-review')).toBeNull();
    expect(screen.getAllByText('Awaiting review').length).toBeGreaterThan(0);
  });

  it('has no section when the type asked nothing', () => {
    view(pickReviewPage(page()));
    expect(screen.queryByRole('region', { name: "Seller's answers" })).toBeNull();
  });

  it('shows an answer as text, never as markup', () => {
    const text = '<img src=x onerror=alert(1)>';
    view(
      page({
        submission: {
          ...page().submission,
          requirements: [ask('site', 'short-text', 'Main site', text)],
        },
      }),
    );
    expect(screen.getByText(text)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('the extra checks of the type', () => {
  const extra = {
    code: 'type-check-premises',
    required: true,
    text: 'The certificate names the premises it covers',
    result: null,
    recordedAt: null,
  };
  const approve = () => screen.getByRole('button', { name: 'Approve' });

  it('are listed after the standard ones and hold Approve until saved here', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: {} });
    view(pickReviewPage(page({ ...ready, checks: [...ready.checks!, extra] })));
    expect(screen.getByText('Standard checks, 1 of 1 required checks settled')).toBeTruthy();
    expect(
      screen.getByText('Checks for this certificate type, 0 of 1 required checks settled'),
    ).toBeTruthy();
    expect(screen.getByText('Record 1 required check first.')).toBeTruthy();
    expect(approve().getAttribute('aria-disabled')).toBe('true');

    const group = within(screen.getByRole('group', { name: /names the premises it covers/ }));
    fireEvent.click(group.getByLabelText('Problem'));
    expect(
      await screen.findByText('1 required check has a problem. Request changes or decline.'),
    ).toBeTruthy();
    expect(approve().getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(group.getByLabelText('Done'));
    await waitFor(() => expect(approve().getAttribute('aria-disabled')).toBeNull());
    expect(call.mock.calls.at(-1)?.[2]).toEqual({
      submissionId: SUB,
      checkCode: 'type-check-premises',
      result: 'done',
    });
    expect(
      screen.getByText('Checks for this certificate type, 1 of 1 required checks settled'),
    ).toBeTruthy();
  });

  it('are not headed apart when the type has none', () => {
    view(page(ready));
    expect(screen.queryByText(/Standard checks/)).toBeNull();
  });

  it('allow Approve once the location and scope are saved here', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: {} });
    view(page({ ...ready, scope: null }));
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Brisbane' } });
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'Beef' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location and scope' }));
    await waitFor(() => expect(approve().getAttribute('aria-disabled')).toBeNull());
  });
});

describe('review errors', () => {
  it('maps the codes of the design and reloads when the record moved', () => {
    expect(reviewProblemOf({ status: 409, code: 'review.not-current-submission' })).toEqual({
      key: 'certificates.review.error.replaced',
      reload: true,
    });
    expect(reviewProblemOf({ status: 422, code: 'review.checks-incomplete' }).reload).toBe(false);
    const codes = [
      'validation.failed',
      'certificate.not-found',
      'review.not-current-submission',
      'review.checks-incomplete',
      'review.checks-missing',
      'review.scope-missing',
      'review.issuer-not-accepting',
      'issuer.not-active',
      'certificate.incomplete',
      'certificate.already-expired',
      'certificate.expired',
      'seller.zone-missing',
      'type.inactive',
      'conflict.stale',
      'conflict.retry',
      'access.denied',
      'access.acting-as-refused',
      'request.throttled',
      'request.csrf',
    ];
    for (const code of codes) {
      const key = reviewProblemOf({ status: 422, code }).key;
      expect(key, code).not.toMatch(/\.unknown$/);
      const leaf = key.split('.').pop() as string;
      expect(Object.keys(messages.certificates.review.error), code).toContain(leaf);
    }
    expect(reviewProblemOf({ status: 400, code: 'constructor' }).key).toMatch(/\.unknown$/);
    expect(reviewProblemOf({ status: 0, code: 'x' }).key).toBe(
      'certificates.review.error.unavailable',
    );
    expect(reviewProblemOf({ status: 400, code: 'x' }).key).toBe(
      'certificates.review.error.unknown',
    );
  });
});

describe('review relay', () => {
  const config: PanelConfig = {
    apiBaseUrl: 'http://api.test',
    hosts: [
      { origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'AU' },
    ],
    passwordMinLength: 15,
    passwordMaxLength: 128,
    marketName: 'Australia',
    locale: 'en-AU',
    supportEmail: 'support@example.com',
    clientAddressKey: null,
  };
  const send = async (method: string, target: string) => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{}', { status: 200 })),
    );
    const request = new Request(`http://admin.localhost:3002/api/${target}`, {
      method,
      headers: {
        host: 'admin.localhost:3002',
        origin: 'http://admin.localhost:3002',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    await relay(config, request, target.split('/'), upstream);
    return upstream.mock.calls.length;
  };

  it('relays the checks, scope, confirmation, three decisions, revoke and one file read', async () => {
    const base = `certification/admin/seller-certificates/${CERT}`;
    for (const action of ['checks', 'scope', 'approve', 'request-changes', 'decline', 'revoke']) {
      expect(await send('POST', `${base}/${action}`)).toBe(1);
    }
    expect(await send('POST', `${base}/issuer-confirmation`)).toBe(1);
    expect(await send('GET', `${base}/issuer-confirmation`)).toBe(0);
    expect(await send('GET', `${base}/documents/${SUB}`)).toBe(1);
    expect(await send('POST', `${base}/documents/${SUB}`)).toBe(0);
    expect(await send('GET', `${base}/documents/not-an-id`)).toBe(0);
    expect(await send('GET', `${base}/documents`)).toBe(0);
    expect(await send('POST', 'certification/admin/seller-certificates/not-an-id/approve')).toBe(0);
  });
});
