// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { agree } from '../../test/confirm-question.ts';
import type * as UploadModule from './upload.ts';

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./upload.ts', async (original) => ({
  ...(await original<typeof UploadModule>()),
  readAsBase64: vi.fn(() => Promise.resolve('QUJD')),
  postWithProgress: vi.fn(),
}));

import { callApi } from '../api/client.ts';
import { CertificateForm } from './certificate-form.tsx';
import { CertificateReview } from './certificate-review.tsx';
import { CertificateStatusPage } from './certificate-status.tsx';
import { certificateProblemOf } from './errors.ts';
import { answersBody, missingFields } from './requirements.ts';
import { postWithProgress } from './upload.ts';
import type {
  CertificateDetail,
  CertificateDocument,
  CertificateDocumentLimits,
  CertificateRequirement,
  CertificateRequirementsState,
  CertificateSummary,
  CertificateTypeOption,
} from './types.ts';

const call = vi.mocked(callApi);
const post = vi.mocked(postWithProgress);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    {node}
  </NextIntlClientProvider>
);

const A = '0190a000-0000-7000-8000-0000000000a1';
const D1 = '0190a000-0000-7000-8000-0000000000d1';
const D2 = '0190a000-0000-7000-8000-0000000000d2';
const D3 = '0190a000-0000-7000-8000-0000000000d3';
const ISSUER = '0190a000-0000-7000-8000-0000000000f1';
const R1 = '0190a000-0000-7000-8000-000000000001';
const R2 = '0190a000-0000-7000-8000-000000000002';

// The Market's type, texts and limits are made up: the panel reads them all from the API.
const limits: CertificateDocumentLimits = {
  mediaTypes: ['image/jpeg', 'image/png', 'application/pdf'],
  maxBytes: 4 * 1024 * 1024,
  maxFiles: 5,
  maxFilesPerRequirement: 2,
  maxPdfPages: 7,
  draftQuotaBytes: 50 * 1024 * 1024,
};
const type: CertificateTypeOption = {
  code: 'type-one',
  names: { en: 'Sample One' },
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  issuers: [{ issuerId: ISSUER, displayName: 'Sample Certifier' }],
};
const ask = (
  key: string,
  kind: string,
  required: boolean,
  title: string,
  more: Partial<CertificateRequirement> = {},
): CertificateRequirement => ({
  key,
  kind,
  required,
  locales: { en: { title, help: null } },
  choices: [],
  ...more,
});
const yesNo = [
  { key: 'yes', labels: { en: 'Yes' } },
  { key: 'no', labels: { en: 'No' } },
];
const mixed = ask('mixed', 'choice', true, 'Do you also handle other goods?', {
  locales: { en: { title: 'Do you also handle other goods?', help: 'Think of storage.' } },
  choices: yesNo,
});
const suppliers = ask('suppliers', 'file', false, 'Supplier list');
const site = ask('site', 'short-text', false, 'Site name');
const audit = ask('audit', 'date', false, 'Last audit');
const promise = ask('promise', 'confirmation', true, 'You keep the original');
const items = [mixed, suppliers, site, audit, promise];

const summary = (over: Partial<CertificateSummary> = {}): CertificateSummary => ({
  certificateId: A,
  typeCode: 'type-one',
  status: 'draft',
  recordStatus: 'draft',
  submitBy: null,
  editable: true,
  deletable: true,
  withdrawable: false,
  createdAt: '2026-11-20T00:00:00.000Z',
  lastChangedAt: '2026-11-20T00:42:00.000Z',
  ...over,
});
const doc = (documentId: string, requirementKey: string | null = null): CertificateDocument => ({
  documentId,
  position: 1,
  mediaType: 'application/pdf',
  byteSize: 1468006,
  pageCount: 2,
  createdAt: '2026-11-20T01:00:00.000Z',
  requirementKey,
});
const state = (over: Partial<CertificateRequirementsState> = {}): CertificateRequirementsState => ({
  publishedRevisionId: R1,
  seenRevisionId: R1,
  changed: false,
  changes: [],
  items,
  answers: {},
  ...over,
});
const detail = (
  requirements: Partial<CertificateRequirementsState> = {},
  over: Partial<CertificateDetail> = {},
): CertificateDetail => ({
  certificate: summary(),
  draft: {
    issuerId: ISSUER,
    certificateNumber: 'NUM-0042',
    issueDate: '2026-07-01',
    expiryDate: '2027-06-30',
    selfDeclared: null,
    selfDeclarationNote: null,
  },
  documents: [doc(D1)],
  requirements: state(requirements),
  ...over,
});
const answered = { mixed: 'no', promise: true } as const;

const form = (value: CertificateDetail, canManage = true, of: CertificateTypeOption = type) =>
  render(
    wrap(
      <CertificateForm
        detail={value}
        type={of}
        canManage={canManage}
        zone="Australia/Brisbane"
        limits={limits}
        csrfToken="csrf"
      />,
    ),
  );
const review = (value: CertificateDetail) =>
  render(
    wrap(
      <CertificateReview detail={value} type={type} zone="Australia/Brisbane" csrfToken="csrf" />,
    ),
  );
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const saves = (answers: CertificateRequirementsState['answers']) =>
  call.mockResolvedValue({
    ok: true,
    status: 200,
    body: {
      certificate: summary(),
      draft: detail().draft,
      typeRevisionId: R1,
      answers,
      withdrawnSubmissionId: null,
    },
  });
const sentBody = () => call.mock.calls[0]?.[2] as Record<string, unknown>;
const missingBox = () => screen.getByRole('alert');

beforeEach(() => {
  vi.clearAllMocks();
  call.mockReset();
  post.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('what is missing, and what a save sends', () => {
  it('counts a required answer by its kind, in the order of the form', () => {
    expect(missingFields(type, detail())).toEqual(['answers.mixed', 'answers.promise']);
    expect(missingFields(type, detail({ answers: answered }))).toEqual([]);
    expect(
      missingFields(type, detail({ answers: { ...answered, mixed: '  ', promise: false } })),
    ).toEqual(['answers.mixed', 'answers.promise']);
  });

  it('keeps the files of the certificate and of a requirement apart', () => {
    const needed = { ...suppliers, required: true };
    expect(missingFields(type, detail({ items: [needed] }))).toEqual(['answers.suppliers']);
    expect(
      missingFields(type, detail({ items: [needed] }, { documents: [doc(D1, 'suppliers')] })),
    ).toEqual(['documents']);
    // A file of a requirement that is gone has to be removed first, as the API says.
    expect(
      missingFields(type, detail({ items: [] }, { documents: [doc(D1), doc(D2, 'gone')] })),
    ).toEqual(['oldFiles']);
  });

  it('asks for the issue date when the validity is limited, as the API does', () => {
    const value = detail({ items: [] });
    const undated = { ...value, draft: { ...value.draft, issueDate: null } };
    expect(missingFields(type, undated)).toEqual([]);
    expect(missingFields({ ...type, maxValidityMonths: 12 }, undated)).toEqual(['issueDate']);
  });

  it('reads a certificate of an older API, without requirements', () => {
    const older: CertificateDetail = { ...detail(), requirements: undefined };
    expect(missingFields(type, older)).toEqual([]);
  });

  it('sends null for no answer, and no file requirement', () => {
    expect(answersBody({ mixed: 'yes', site: ' North ', promise: false }, items)).toEqual({
      mixed: 'yes',
      site: 'North',
      audit: null,
      promise: null,
    });
  });

  it('has its own words for a refused answer', () => {
    const { fields } = certificateProblemOf({
      status: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'answers.mixed', code: 'unknown' }] },
    });
    expect(fields).toEqual({ 'answers.mixed': 'certification.form.error.choice-gone' });
    expect(
      certificateProblemOf({ status: 409, code: 'certificate.requirements-changed' }),
    ).toMatchObject({ key: 'certification.error.requirements-changed', then: 'reload' });
  });
});

describe('the requirements in the form', () => {
  it('shows one row per requirement, by its kind, with Required and Optional', () => {
    form(detail({ answers: { ...answered, site: 'North kitchen', audit: '2026-05-31' } }));
    const group = screen.getByRole('group', { name: 'Do you also handle other goods? (required)' });
    expect(within(group).getByRole<HTMLInputElement>('radio', { name: 'No' }).checked).toBe(true);
    expect(within(group).getByText('Think of storage.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Site name (optional)').value).toBe(
      'North kitchen',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Last audit (optional)').value).toBe(
      '2026-05-31',
    );
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'You keep the original (required)' })
        .checked,
    ).toBe(true);
    const files = screen.getByRole('group', { name: 'Supplier list (optional)' });
    expect(within(files).getByText('JPEG, PNG or PDF. Up to 2 files.')).toBeTruthy();
  });

  it('has no Requirements card for a type that asks nothing more, and sends no answers to an older API', async () => {
    const older: CertificateDetail = { ...detail(), requirements: undefined };
    form(older);
    expect(screen.queryByRole('heading', { name: 'Requirements' })).toBeNull();
    saves({});
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sentBody()).not.toHaveProperty('answers');
    expect(sentBody()).not.toHaveProperty('typeRevisionId');
  });

  it('saves the answers with the revision the form showed', async () => {
    form(detail());
    saves({ mixed: 'yes', site: 'North' });
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.change(screen.getByLabelText('Site name (optional)'), {
      target: { value: 'North ' },
    });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({
      typeRevisionId: R1,
      answers: { mixed: 'yes', site: 'North', audit: null, promise: null },
    });
    expect(await screen.findByText('Draft saved')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('says when an opened draft was saved, but not for one just started', () => {
    form(detail());
    expect(screen.getByText('at 20 Nov 2026, 10:42 am')).toBeTruthy();
    cleanup();
    form(detail({}, { certificate: summary({ lastChangedAt: '2026-11-20T00:00:00.000Z' }) }));
    expect(screen.queryByText('Draft saved')).toBeNull();
  });

  it('clears an optional choice, and never a required one', () => {
    form(
      detail({
        items: [mixed, { ...mixed, key: 'other', required: false }],
        answers: { mixed: 'no', other: 'yes' },
      }),
    );
    const clear = screen.getAllByRole('button', { name: /^Clear answer/ });
    expect(clear).toHaveLength(1);
    fireEvent.click(clear[0]!);
    const optional = screen.getByRole('group', { name: /optional/ });
    for (const radio of within(optional).getAllByRole<HTMLInputElement>('radio')) {
      expect(radio.checked).toBe(false);
    }
    expect(document.activeElement).toBe(within(optional).getAllByRole('radio')[0]);
  });

  it('offers many choices as a list', () => {
    const choices = Array.from({ length: 6 }, (_, n) => ({
      key: `c${n}`,
      labels: { en: `Choice ${n}` },
    }));
    form(detail({ items: [{ ...mixed, choices }] }));
    expect(
      screen.getByRole('combobox', { name: 'Do you also handle other goods? (required)' }),
    ).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('is read only for a view-only role', () => {
    form(detail({ answers: answered }), false);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'No' }).disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Site name (optional)').disabled).toBe(true);
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('small rules of the fields', () => {
  it('ticks a confirmation by its words too', () => {
    form(detail());
    fireEvent.click(screen.getByText('I confirm this'));
    expect(screen.getByLabelText<HTMLInputElement>(/You keep the original/).checked).toBe(true);
  });

  it('marks the issue date as optional unless the validity is limited', () => {
    form(detail());
    expect(screen.getByLabelText('Issue date (optional)')).toBeTruthy();
    cleanup();
    form(detail(), true, { ...type, maxValidityMonths: 12 });
    expect(screen.getByLabelText('Issue date')).toBeTruthy();
  });
});

describe('the error summary', () => {
  it('names each missing item on Review, stays on the form, and forgets one that is filled in', async () => {
    form(detail());
    press('Review');
    await waitFor(() => expect(missingBox().textContent).toContain('2 items are missing'));
    expect(router.push).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(missingBox());
    expect(screen.getAllByText('Choose an answer.').length).toBeGreaterThan(0);

    // The link lands on the first choice of the question.
    fireEvent.click(
      within(missingBox()).getByRole('link', { name: 'Do you also handle other goods?' }),
    );
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Yes' }));

    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    expect(missingBox().textContent).toContain('1 item is missing');
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByRole('alert')).toBeNull();

    saves(answered);
    press('Review');
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/settings/certificates/${A}/review`),
    );
  });

  it('puts what the API refuses under its field', async () => {
    form(detail({ answers: answered }));
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'answers.site', code: 'too-long' }] },
      },
    });
    fireEvent.change(screen.getByLabelText('Site name (optional)'), { target: { value: 'N' } });
    press('Save draft');
    expect(await screen.findByText('1 field needs fixing')).toBeTruthy();
    expect(screen.getByLabelText('Site name (optional)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('This is too long. Use at most 300 characters.')).toBeTruthy();
  });

  it('does not list the issuer while it is being checked', async () => {
    const value = detail({ answers: answered });
    form({
      ...value,
      certificate: summary({ status: 'draft-issuer-not-listed' }),
      draft: { ...value.draft, issuerId: null },
    });
    press('Review');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });
});

describe('the files of a requirement', () => {
  const input = (group: HTMLElement) => {
    const found = group.querySelector<HTMLInputElement>('input[type="file"]');
    if (found === null) throw new Error('no file input');
    return found;
  };
  const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' });
  const uploaded = (documentId: string, requirementKey: string | null) => ({
    ok: true as const,
    status: 201,
    body: { ...doc(documentId, requirementKey), withdrawnSubmissionId: null },
  });

  it('sends a file with its requirement, and it then counts as the answer', async () => {
    form(detail({ items: [{ ...suppliers, required: true }] }));
    press('Review');
    await waitFor(() => expect(missingBox().textContent).toContain('1 item is missing'));
    const group = screen.getByRole('group', { name: 'Supplier list (required)' });
    post.mockResolvedValue(uploaded(D2, 'suppliers'));
    fireEvent.change(input(group), { target: { files: [pdf('list.pdf')] } });
    await waitFor(() => expect(within(group).getByText('Ready')).toBeTruthy());
    expect(post.mock.calls[0]?.[1]).toEqual({ data: 'QUJD', requirementKey: 'suppliers' });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    press('Review');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('says that the requirements changed when a file withdraws a submission under review', async () => {
    form(
      detail(
        {
          answers: answered,
          publishedRevisionId: R2,
          changed: true,
          changes: [{ key: 'mixed', change: 'changed' }],
        },
        {
          certificate: summary({ status: 'awaiting-review', deletable: false, withdrawable: true }),
        },
      ),
    );
    expect(screen.queryByText('The requirements have changed')).toBeNull();
    const uploading = uploaded(D2, 'suppliers');
    post.mockResolvedValue({
      ...uploading,
      body: { ...uploading.body, withdrawnSubmissionId: D1 },
    });
    call.mockResolvedValue({ ok: true, status: 200, body: detail() });
    const group = screen.getByRole('group', { name: 'Supplier list (optional)' });
    fireEvent.change(input(group), { target: { files: [pdf('list.pdf')] } });
    press('Save and withdraw');
    const title = await screen.findByText('The requirements have changed');
    expect(document.activeElement?.contains(title)).toBe(true);
  });

  it('sends a file of the certificate without a requirement', async () => {
    form(detail({ answers: answered }));
    const card = document.getElementById('certificate-documents')!;
    post.mockResolvedValue(uploaded(D2, null));
    fireEvent.change(input(card), { target: { files: [pdf('page.pdf')] } });
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toEqual({ data: 'QUJD' });
  });

  it('stops at the limit of one requirement, and at the limit of the whole certificate', () => {
    form(detail({}, { documents: [doc(D1), doc(D2, 'suppliers'), doc(D3, 'suppliers')] }));
    const group = screen.getByRole('group', { name: 'Supplier list (optional)' });
    expect(input(group).disabled).toBe(true);
    expect(
      within(group).getByText("You've added the most files allowed for this item."),
    ).toBeTruthy();
    expect(input(document.getElementById('certificate-documents')!).disabled).toBe(false);
    cleanup();
    const five = ['1', '2', '3', '4', '5'].map((n) => doc(`${D1.slice(0, -1)}${n}`));
    form(detail({}, { documents: five }));
    const full = screen.getByRole('group', { name: 'Supplier list (optional)' });
    expect(input(full).disabled).toBe(true);
    expect(within(full).getByText("You've added the most files allowed.")).toBeTruthy();
  });

  it('reads the requirements again when the one of the file is gone', async () => {
    form(detail());
    post.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'requirementKey', code: 'unknown' }] },
      },
    });
    const group = screen.getByRole('group', { name: 'Supplier list (optional)' });
    fireEvent.change(input(group), { target: { files: [pdf('list.pdf')] } });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(within(group).getByText(/the requirements have changed/)).toBeTruthy();
  });

  it('asks to remove the files that are no longer needed, then lets the seller go on', async () => {
    form(detail({ answers: answered }, { documents: [doc(D1), doc(D2, 'gone')] }));
    expect(screen.getByRole('heading', { name: 'Files no longer needed' })).toBeTruthy();
    press('Review');
    await waitFor(() => expect(missingBox().textContent).toContain('Files no longer needed'));
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { removed: true, withdrawnSubmissionId: null },
    });
    const old = document.getElementById('certificate-oldFiles')!;
    fireEvent.click(within(old).getByRole('button', { name: 'Remove File 1' }));
    await agree('Remove');
    expect(await screen.findByText('All removed.')).toBeTruthy();
    expect(call.mock.calls[0]?.[1]).toBe(`certification/seller/certificates/${A}/documents/${D2}`);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    press('Review');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });
});

describe('when the requirements change', () => {
  const changed = {
    publishedRevisionId: R2,
    seenRevisionId: R1,
    changed: true,
    changes: [
      { key: 'mixed', change: 'added' },
      { key: 'site', change: 'changed' },
      { key: 'gone', change: 'removed' },
    ],
  };

  it('says what is new and marks it; Review saves with the new revision although nothing was typed', async () => {
    form(detail({ ...changed, answers: answered }));
    const banner = screen.getByText('The requirements have changed').closest('div')!;
    const text = document.body.textContent ?? '';
    expect(banner).toBeTruthy();
    expect(text).toContain('Check the 2 new or changed items before you submit:');
    expect(text).toContain('1 item is no longer needed.');
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.getByText('Changed')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Site name' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Site name (optional)'));

    saves(answered);
    press('Review');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(sentBody()).toMatchObject({ typeRevisionId: R2 });
    expect(screen.queryByText('The requirements have changed')).toBeNull();
  });

  it('says so too when only other conditions changed', () => {
    form(detail({ ...changed, changes: [], answers: answered }));
    expect(screen.getByText(/other conditions changed/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See all requirements' }).getAttribute('href')).toBe(
      '/settings/certificates/requirements/type-one',
    );
  });

  it('leaves a submission under review alone, which keeps its own requirements', () => {
    form(
      detail(
        { ...changed, answers: answered },
        {
          certificate: summary({ status: 'awaiting-review', editable: false, withdrawable: true }),
          documents: [doc(D1), doc(D2, 'gone')],
        },
      ),
    );
    expect(screen.queryByText('The requirements have changed')).toBeNull();
    expect(screen.queryByText('New')).toBeNull();
    expect(screen.queryByText('Files no longer needed')).toBeNull();
  });

  it('says so once a save has withdrawn the submission, until the next save', async () => {
    form(
      detail(
        { ...changed, answers: answered },
        {
          certificate: summary({ status: 'awaiting-review', deletable: false, withdrawable: true }),
        },
      ),
    );
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        certificate: summary(),
        draft: { ...detail().draft, certificateNumber: 'NUM-0043' },
        typeRevisionId: R2,
        answers: answered,
        withdrawnSubmissionId: D2,
      },
    });
    fireEvent.change(screen.getByLabelText('Certificate number'), {
      target: { value: 'NUM-0043' },
    });
    press('Save draft');
    press('Save and withdraw');
    const title = await screen.findByText('The requirements have changed');
    expect(call.mock.calls[0]![1]).toContain('withdraw');
    expect(document.activeElement?.contains(title)).toBe(true);
    expect(screen.getByText('New')).toBeTruthy();

    press('Review');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('The requirements have changed')).toBeNull();
  });

  it('shows them in a renewal, beside the certificate that stays valid', () => {
    form(
      detail(
        { ...changed, answers: { mixed: 'no' } },
        {
          certificate: summary({
            status: 'approved',
            deletable: false,
            validUntil: '2027-06-30',
          }),
        },
      ),
    );
    expect(screen.getByText(/stays valid until 30 June 2027/)).toBeTruthy();
    expect(screen.getByText('The requirements have changed')).toBeTruthy();
    // The earlier answer is filled in.
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'No' }).checked).toBe(true);
  });

  it('holds Submit on the review page and leads to the form', () => {
    review(detail({ ...changed, answers: answered }));
    const submit = screen.getByRole('button', { name: 'Submit for review' });
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(submit);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Check the requirements' }).getAttribute('href')).toBe(
      `/settings/certificates/${A}`,
    );
  });

  it('does the same when they change between the form and Submit', async () => {
    review(detail({ answers: answered }));
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'certificate.requirements-changed' },
    });
    press('Submit for review');
    expect(await screen.findByText('Check the changed requirements first.')).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    const title = screen.getByText('The requirements have changed');
    expect(document.activeElement?.contains(title)).toBe(true);
  });

  it('moves the focus to any other refusal of Submit', async () => {
    review(detail({ answers: answered }));
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    press('Submit for review');
    const message = await screen.findByText(/This certificate has changed/);
    expect(document.activeElement?.contains(message)).toBe(true);
  });
});

describe('the answers after the form', () => {
  it('lists them on the review page, with Edit back to each', () => {
    review(
      detail(
        { answers: { ...answered, audit: '2026-05-31' } },
        { documents: [doc(D1), doc(D2, 'suppliers')] },
      ),
    );
    const row = (name: string) => screen.getByText(name).closest('div')!;
    expect(row('Do you also handle other goods?').textContent).toContain('No');
    expect(row('Supplier list').textContent).toContain('File 1 · PDF · 2 pages');
    expect(row('Site name').textContent).toContain('—');
    expect(row('Last audit').textContent).toContain('31 May 2026');
    expect(row('You keep the original').textContent).toContain('Confirmed');
    expect(row('Certificate file').textContent).toContain('Page 1 · PDF · 2 pages');
    expect(screen.getByRole('link', { name: 'Edit Last audit' }).getAttribute('href')).toBe(
      `/settings/certificates/${A}#certificate-answers.audit`,
    );
  });

  it('marks what the API says is missing by its requirement', async () => {
    review(detail({ answers: answered }));
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'certificate.incomplete',
        details: { fields: [{ path: 'answers.mixed', code: 'required' }] },
      },
    });
    press('Submit for review');
    expect(await screen.findByText('Missing')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Finish 1 item first.' }).getAttribute('href')).toBe(
      `/settings/certificates/${A}#certificate-answers.mixed`,
    );
  });

  it('shows them on the status page; one the submission was never asked is left out', () => {
    const page = (requirements: Partial<CertificateRequirementsState>) =>
      render(
        wrap(
          <CertificateStatusPage
            detail={detail(requirements, {
              certificate: summary({
                status: 'awaiting-review',
                editable: false,
                withdrawable: true,
              }),
            })}
            type={type}
            canManage
            account="approved"
            zone="Australia/Brisbane"
            csrfToken="csrf"
          />,
        ),
      );
    page({ answers: answered });
    expect(screen.getByText('Do you also handle other goods?')).toBeTruthy();
    expect(screen.getByText('Site name')).toBeTruthy();
    cleanup();
    page({ answers: answered, changed: true });
    expect(screen.getByText('Do you also handle other goods?')).toBeTruthy();
    expect(screen.queryByText('Site name')).toBeNull();
  });
});
