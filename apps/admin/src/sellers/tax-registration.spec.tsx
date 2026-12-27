// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { expectToast } from '../../test/toast-spy.ts';
import { TaxRegistrationCard } from './tax-registration-card.tsx';
import {
  draftBodyOf,
  fieldErrorsOf,
  lastInstantOf,
  sellerToday,
  startForm,
  taxProblemOf,
  type TaxSubject,
} from './tax-registration-model.ts';
import {
  taxRegistrationOf,
  type TaxAnswer,
  type TaxCheck,
  type TaxPeriod,
  type TaxRegistration,
} from './tax-registration-types.ts';

// The GST card of a seller (tax section PR 0.5; design v7, example 8). The same page for a Market
// with another zone and no register.

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SELLER = id(1);
const PATH = `sellers/admin/${SELLER}/tax-registration`;
const REASON = 'The letter shows the registration.';
const period = (over: Partial<TaxPeriod> = {}): TaxPeriod => ({
  id: id(10),
  registered: false,
  from: '2026-01-12',
  zone: 'Australia/Brisbane',
  validFrom: '2026-01-11T14:00:00Z',
  validTo: null,
  recordedBy: 'seller',
  recordedAt: '2026-01-12T02:00:00Z',
  replacedAt: null,
  ...over,
});
const answer = (over: Partial<TaxAnswer> = {}): TaxAnswer => ({
  periodId: id(10),
  registered: false,
  from: '2026-01-12',
  state: 'differs',
  settledBy: null,
  settledAt: null,
  differsSince: '2026-12-25T03:00:00Z',
  deadline: '2027-01-08T03:00:00Z',
  lastCheck: { result: 'differs', at: '2026-12-25T03:00:00Z' },
  holdsApproval: false,
  ...over,
});
const view = (over: Partial<TaxRegistration> = {}): TaxRegistration => ({
  sellerId: SELLER,
  stage: 'approved',
  zone: 'Australia/Brisbane',
  answer: answer(),
  periods: [period()],
  lookup: 'configured',
  checks: [],
  changes: [],
  ...over,
});
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details = {}): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, details },
});
const mount = (body: TaxRegistration | null, canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StepUpProvider>
        <TaxRegistrationCard sellerId={SELLER} view={body} canManage={canManage} csrfToken="csrf" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const paths = () => call.mock.calls.map(([method, path]) => `${method} ${path}`);

async function addFile(name = 'letter.pdf', size?: number) {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await Promise.resolve();
}

beforeEach(() => {
  call.mockReset();
  router.refresh.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('GST card model', () => {
  const subject: TaxSubject = {
    kind: 'correct',
    periodId: id(10),
    registered: true,
    from: '2026-01-12',
    differs: false,
  };

  it('starts a change on the other status, and a correction on what is stored', () => {
    expect(startForm({ ...subject, kind: 'change' })).toMatchObject({
      registered: false,
      start: 'now',
    });
    expect(startForm(subject)).toMatchObject({ registered: true, from: '2026-01-12' });
    expect(startForm({ ...subject, kind: 'first', registered: null })).toMatchObject({
      registered: null,
    });
  });

  it('names every missing value and refuses a day that has not come yet', () => {
    const form = { ...startForm({ ...subject, kind: 'first', registered: null }) };
    expect(fieldErrorsOf({ ...subject, kind: 'first' }, form, 0, '2026-12-25')).toEqual({
      registered: 'registered-missing',
      reason: 'reason-short',
      evidence: 'evidence-missing',
    });
    const dated = {
      registered: true,
      start: 'earlier',
      from: '2026-12-26',
      reason: REASON,
    } as const;
    expect(fieldErrorsOf(subject, dated, 1, '2026-12-25')).toEqual({ from: 'from-future' });
    expect(fieldErrorsOf(subject, { ...dated, from: '' }, 1, '2026-12-25')).toEqual({
      from: 'from-missing',
    });
    expect(fieldErrorsOf(subject, { ...dated, from: '2026-01-12' }, 1, '2026-12-25')).toEqual({
      from: 'nothing-changed',
    });
    expect(
      fieldErrorsOf(
        subject,
        { ...dated, from: '2026-01-10', reason: 'x'.repeat(501) },
        1,
        '2026-12-25',
      ),
    ).toEqual({ reason: 'reason-long' });
  });

  it('sends a date only when it is another one, and a period only where one is named', () => {
    const form = {
      registered: false,
      start: 'earlier',
      from: '2026-01-12',
      reason: ` ${REASON} `,
    } as const;
    expect(draftBodyOf(subject, form, ['e'])).toEqual({
      kind: 'correct',
      targetPeriodId: id(10),
      registered: false,
      reason: REASON,
      evidenceIds: ['e'],
      reportId: null,
    });
    expect(
      draftBodyOf({ ...subject, kind: 'change' }, { ...form, from: '2026-02-01' }, []),
    ).toEqual(expect.objectContaining({ kind: 'change', effectiveFrom: '2026-02-01' }));
    expect(
      draftBodyOf({ ...subject, kind: 'change' }, { ...form, start: 'now' }, []),
    ).not.toHaveProperty('effectiveFrom');
  });

  it('reads today on the seller`s clock and ends a period on its last day', () => {
    const now = new Date('2026-12-24T15:00:00Z');
    expect(sellerToday('Australia/Brisbane', now)).toBe('2026-12-25');
    expect(sellerToday('Pacific/Honolulu', now)).toBe('2026-12-24');
    expect(lastInstantOf(period({ validTo: '2026-11-30T14:00:00Z' }))).toBe(
      '2026-11-30T13:59:59.999Z',
    );
    expect(lastInstantOf(period())).toBeNull();
  });

  it('has a text for every refusal, and reads the page again for a stale one', () => {
    const texts = messages.sellers.tax.error as Record<string, string>;
    for (const code of ['tax.period-order', 'file.scan-unavailable', 'lookup.limit', 'other']) {
      expect(texts[taxProblemOf({ status: 400, code }).key]).toBeTruthy();
    }
    expect(taxProblemOf({ status: 409, code: 'conflict.stale' })).toEqual({
      key: 'stale',
      reload: true,
    });
    expect(taxProblemOf({ status: 413, code: 'unknown' }).key).toBe('file-size');
    expect(taxProblemOf({ status: 0, code: 'network' }).key).toBe('unavailable');
    expect(taxRegistrationOf({ stage: 'approved' })).toBeNull();
    expect(taxRegistrationOf(view())).not.toBeNull();
  });
});

describe('GST card', () => {
  it('says that the business number is not active, until the register says otherwise', () => {
    const check = (outcome: TaxCheck['outcome']): TaxCheck => ({
      outcome,
      registered: null,
      registeredFrom: null,
      at: '2026-12-25T03:00:00Z',
    });
    const settled = answer({ state: 'settled', settledBy: 'register' });
    for (const outcome of ['not-found', 'cancelled'] as const) {
      mount(view({ answer: settled, checks: [check('unavailable'), check(outcome)] }));
      expect(screen.getByText('Business number not active')).toBeTruthy();
      cleanup();
    }
    // Also for a seller without a GST answer, with the way to ask again.
    mount(view({ answer: null, periods: [], checks: [check('cancelled')] }));
    expect(screen.getByText('Business number not active')).toBeTruthy();
    expect(button('Check ABN now')).toBeTruthy();
    cleanup();
    mount(view({ answer: settled, checks: [check('active'), check('cancelled')] }));
    expect(screen.queryByText('Business number not active')).toBeNull();
  });

  it('shows the period, its source, the last check and the deadline', () => {
    mount(view());
    const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual([
      'Not registeredDiffers from the register',
      '12 Jan 2026',
      'Now',
      'Seller, recorded 12 Jan 2026',
      '25 Dec 2026, 3:00 am UTC, differs',
      'Fix',
    ]);
    expect(screen.getByText(/confirm it with evidence by 8 Jan 2027/)).toBeTruthy();
    expect(button('Check ABN now')).toBeTruthy();
    expect(button('Change status')).toBeTruthy();
  });

  it('gives a role that may only look no button that changes something', () => {
    mount(view(), false);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.getByText('The business register gives a different answer')).toBeTruthy();
  });

  it('never calls an answer checked in a Market without a register, and lets an admin confirm it', () => {
    mount(
      view({
        lookup: 'none',
        zone: 'Pacific/Auckland',
        answer: answer({ state: 'not-checked', lastCheck: null, deadline: null }),
      }),
    );
    expect(screen.queryByRole('button', { name: 'Check ABN now' })).toBeNull();
    expect(screen.getAllByText('Not checked')).toHaveLength(2);
    expect(screen.getByText(/no register lookup/)).toBeTruthy();
    press('Confirm with evidence');
    expect(screen.getByRole('dialog').textContent).not.toMatch(/register differs/);
  });

  it('keeps a corrected period in the list, without a button', () => {
    mount(
      view({
        answer: answer({ state: 'settled', settledBy: 'admin' }),
        periods: [
          period(),
          period({ id: id(9), registered: true, replacedAt: '2026-12-25T00:00:00Z' }),
        ],
      }),
    );
    const [, , corrected] = screen.getAllByRole('row');
    expect(within(corrected!).getByText('Corrected')).toBeTruthy();
    expect(within(corrected!).queryByText('Now')).toBeNull();
    expect(within(corrected!).queryByRole('button')).toBeNull();
    expect(screen.getByText('Confirmed by an admin')).toBeTruthy();
  });

  it('says that an application waits, with the confirmation as the way out', () => {
    mount(
      view({
        stage: 'application',
        periods: [],
        answer: answer({ from: null, deadline: null, holdsApproval: true }),
      }),
    );
    expect(screen.getByText(/can't be approved until/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
    expect(button('Confirm with evidence')).toBeTruthy();
  });

  it('says when it cannot be read, and when there is no answer', () => {
    mount(null);
    expect(screen.getByText('The GST details could not be loaded.')).toBeTruthy();
    cleanup();
    mount(view({ answer: null, periods: [] }));
    expect(button('Record status')).toBeTruthy();
  });

  it('says that buyers cannot buy and why, or only what the rule would do while it is off', () => {
    const closed = { enforced: true, reason: 'not-registered' } as const;
    mount(view({ buying: closed }));
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toMatch(/^Buyers can't buy from this seller/);
    expect(banner.textContent).toMatch(/tax adviser has not confirmed/);
    expect(banner.textContent).toMatch(/get paid/);
    cleanup();
    mount(view({ answer: null, periods: [], buying: { ...closed, enforced: false } }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/is off in this market. If it were on/)).toBeTruthy();
  });

  it('says that a difference only warns, before and after its date and with the rule off', () => {
    const open = { enforced: true, reason: null } as const;
    const off = { enforced: false, reason: 'not-settled' } as const;
    const late = answer({ deadline: '2026-01-08T03:00:00Z' });
    for (const over of [{ buying: open }, { buying: off }, { buying: open, answer: late }]) {
      mount(view(over));
      expect(screen.getByText(/^This difference does not stop buyers\./)).toBeTruthy();
      cleanup();
    }
    mount(view({ buying: open }));
    expect(screen.getByText(/confirm it with evidence by 8 Jan 2027/)).toBeTruthy();
    cleanup();
    // The Market's rule may close the shop at the date instead.
    mount(view({ buying: { ...open, differenceCloses: true } }));
    expect(screen.getByText("After that, buyers can't buy from this seller.")).toBeTruthy();
    expect(screen.queryByText(/does not stop buyers/)).toBeNull();
    cleanup();
    // An application is not open for buying, and a seller without a difference gets no warning.
    const settled = answer({ state: 'settled', settledBy: 'register', deadline: null });
    for (const over of [{ buying: null }, { buying: open, answer: settled }]) {
      mount(view(over));
      expect(screen.queryByText(/does not stop buyers/)).toBeNull();
      cleanup();
    }
  });

  it('gives a closed seller no date: no time is left', () => {
    mount(view({ buying: { enforced: true, reason: 'not-settled' } }));
    expect(screen.getByText("Fix the seller's answer or confirm it with evidence.")).toBeTruthy();
    expect(screen.queryByText(/by 8 Jan 2027|does not stop buyers/)).toBeNull();
  });

  it('asks the register once and reads the page again', async () => {
    call.mockResolvedValue(ok({ answer: 'active', state: 'settled' }));
    mount(view());
    press('Check ABN now');
    press('Check ABN now');
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call.mock.calls).toEqual([['POST', `${PATH}/check`, {}, 'csrf']]);
    await expectToast('The register was checked.');
  });

  it('keeps an unreachable register and a limit on the page', async () => {
    call.mockResolvedValue(ok({ answer: 'unavailable', state: 'differs' }));
    mount(view());
    press('Check ABN now');
    expect(await screen.findByText(/couldn't be reached. The last result stays/)).toBeTruthy();
    call.mockResolvedValue(refuse(429, 'lookup.limit'));
    press('Check ABN now');
    expect(await screen.findByText(/used today's register checks/)).toBeTruthy();
  });

  it('shows the register`s answers and the changes with their reason and files', () => {
    mount(
      view({
        periods: [
          period(),
          period({
            ...{ id: id(9), registered: true, from: '2026-01-01' },
            replacedAt: '2026-12-25T04:00:00Z',
          }),
        ],
        checks: [
          {
            outcome: 'active',
            registered: true,
            registeredFrom: '2024-07-01',
            at: '2026-12-25T03:00:00Z',
          },
          { outcome: 'active', registered: null, registeredFrom: null, at: '2026-12-24T03:00:00Z' },
        ],
        changes: [
          {
            id: id(30),
            kind: 'correct',
            periodId: id(10),
            replacedPeriodId: id(9),
            registered: false,
            ordersAffected: 1,
            reason: REASON,
            changedBy: null,
            at: '2026-12-25T04:00:00Z',
            evidence: [
              { id: id(40), mediaType: 'application/pdf', byteSize: 2048, removed: false },
              { id: id(41), mediaType: 'image/jpeg', byteSize: 2048, removed: true },
            ],
          },
        ],
      }),
    );
    press('Latest ABN checks (2)');
    expect(screen.getByText('Registered for GST since 1 July 2024')).toBeTruthy();
    expect(screen.getByText("The register didn't show a GST status")).toBeTruthy();
    press('Changes by admins (1)');
    expect(screen.getByText('Corrected to: Not registered from 12 Jan 2026')).toBeTruthy();
    expect(screen.getByText('Before: Registered from 1 Jan 2026')).toBeTruthy();
    expect(screen.getByText(REASON)).toBeTruthy();
    expect(screen.getByText('1 paid order in the changed time')).toBeTruthy();
    expect(button('Download file 1 (PDF, 2 KB)')).toBeTruthy();
    expect(screen.getByText('File 2 was deleted after its retention period.')).toBeTruthy();
  });
});

describe('GST change', () => {
  const DRAFT = {
    draftId: id(60),
    subject: `${id(60)}:3`,
    expiresAt: '',
    ordersAffected: 12,
    registerDiffers: false,
  };
  const evidence = { id: id(50), mediaType: 'application/pdf', byteSize: 8 };

  async function toEffect() {
    press('Change status');
    fireEvent.click(screen.getByRole('radio', { name: 'On an earlier date' }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: REASON } });
    call.mockResolvedValueOnce(ok(evidence));
    await addFile();
    await screen.findByText('letter.pdf');
    call.mockResolvedValueOnce(ok(DRAFT));
    press('Next');
    await screen.findByTestId('tax-effect');
  }

  it('stores a draft, says what it does, then asks a code for that draft and saves it', async () => {
    mount(view());
    await toEffect();
    expect(call.mock.calls[0]).toEqual([
      'POST',
      `${PATH}/evidence`,
      { file: btoa('%PDF-1.7') },
      'csrf',
    ]);
    expect(call.mock.calls[1]![2]).toEqual({
      kind: 'change',
      registered: true,
      effectiveFrom: '2026-02-01',
      reason: REASON,
      evidenceIds: [id(50)],
      reportId: null,
    });
    expect(document.activeElement).toBe(screen.getByTestId('tax-effect'));
    const effect = screen.getByTestId('tax-effect').textContent;
    expect(effect).toMatch(/Registered from 1 Feb 2026/);
    expect(effect).toMatch(/12 paid orders were placed in the changed time. They stay as they are/);
    call.mockResolvedValueOnce(
      refuse(403, 'second-factor.required', { actionKey: 'sellers.tax-registration.change' }),
    );
    press('Save');
    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(within(code).getByText(/record or change a seller's GST registration/)).toBeTruthy();
    // A closed code dialog sends nothing and leaves the change open.
    fireEvent.click(within(code).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Confirm it is you' })).toBeNull(),
    );
    expect(screen.getByTestId('tax-effect')).toBeTruthy();
    call.mockResolvedValueOnce(ok({ changeId: id(60), periodId: id(12), ordersAffected: 12 }));
    press('Save');
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call.mock.lastCall!.slice(0, 3)).toEqual([
      'POST',
      `${PATH}/changes`,
      { draftId: id(60) },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await expectToast('GST status saved');
  });

  it('goes back to the form, with what was written, when the draft is too old', async () => {
    mount(view());
    await toEffect();
    call.mockResolvedValueOnce(refuse(404, 'tax.draft-not-found'));
    press('Save');
    expect(await screen.findByText(/waited too long/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
    expect(screen.getByText('letter.pdf')).toBeTruthy();
  });

  it('puts a refused date at its field, and says when the register still differs', async () => {
    mount(view());
    await toEffect();
    press('Back');
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
    call.mockResolvedValueOnce(refuse(409, 'tax.period-order'));
    press('Next');
    const date = screen.getByLabelText('Start date');
    await waitFor(() => expect(date.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('radio', { name: 'Now' }));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'On an earlier date' }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-03-01' } });
    call.mockResolvedValueOnce(ok({ ...DRAFT, registerDiffers: true }));
    press('Next');
    expect((await screen.findByTestId('tax-effect')).textContent).toMatch(
      /business register still gives a different answer/,
    );
  });

  it('offers a reload when the seller changed meanwhile', async () => {
    mount(view());
    await toEffect();
    call.mockResolvedValueOnce(refuse(409, 'conflict.stale'));
    press('Save');
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('sends nothing until everything is there', () => {
    mount(view({ answer: null, periods: [] }));
    press('Record status');
    press('Next');
    expect(screen.getByText('Choose a status.')).toBeTruthy();
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(screen.getByText('Add at least one file.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows why a file was refused and keeps none of it', async () => {
    mount(view());
    press('Change status');
    call.mockResolvedValueOnce(refuse(503, 'file.scan-unavailable'));
    await addFile();
    expect(await screen.findByText(/could not be scanned for malware/)).toBeTruthy();
    await addFile('big.pdf', 5 * 1024 * 1024 + 1);
    expect(await screen.findByText('This file is larger than 5 MB.')).toBeTruthy();
    expect(call).toHaveBeenCalledOnce();
    expect(screen.queryByText('big.pdf')).toBeNull();
  });

  it('asks before a file is removed, and before what was written is lost', async () => {
    mount(view());
    press('Change status');
    call.mockResolvedValueOnce(ok(evidence));
    await addFile();
    await screen.findByText('letter.pdf');
    press('Cancel');
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    call.mockResolvedValueOnce(ok(null));
    press('Remove letter.pdf');
    const ask = await screen.findByRole('dialog', { name: 'Remove letter.pdf?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(paths()).toContain(`DELETE ${PATH}/evidence/${id(50)}`));
    expect(screen.queryByText('letter.pdf')).toBeNull();
  });
});

describe('a report the seller sent (tax section PR 4.1)', () => {
  const report = {
    id: id(70),
    version: 3,
    registered: true,
    effectiveFrom: '2026-12-20',
    createdAt: '2026-12-26T03:00:00Z',
    status: 'open',
  } as const;

  it('says what the seller reported, and gives a reader no way to settle it', () => {
    mount(view({ report }), false);
    expect(screen.getByText('The seller sent a GST report')).toBeTruthy();
    expect(screen.getByText(/It says: Registered from 20 Dec 2026\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn down' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review report' })).toBeNull();
  });

  it('starts the change from the report and still asks for the evidence', () => {
    mount(view({ report }));
    press('Review report');
    const dialog = within(screen.getByRole('dialog', { name: 'Change GST status' }));
    expect(dialog.getByLabelText<HTMLInputElement>('Start date').value).toBe('2026-12-20');
    fireEvent.click(dialog.getByRole('button', { name: 'Next' }));
    expect(dialog.getByText('Add at least one file.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('says before the save that another answer closes the report as not accepted', async () => {
    call.mockResolvedValue(
      ok({
        draftId: id(60),
        subject: 's',
        expiresAt: '',
        ordersAffected: 0,
        registerDiffers: true,
      }),
    );
    mount(view({ report }));
    // The only "Confirm with evidence" of this card is in the notice of the difference.
    press('Confirm with evidence');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REASON } });
    call.mockResolvedValueOnce(ok({ id: id(50), mediaType: 'application/pdf', byteSize: 1000 }));
    await addFile();
    await screen.findByText(/letter\.pdf/);
    press('Next');
    expect(await screen.findByText(/closes the seller's open report as not accepted/)).toBeTruthy();
    // The API checks that the open report is the one shown here.
    expect(call.mock.lastCall?.[2]).toMatchObject({ kind: 'confirm', reportId: report.id });
  });

  it.each([
    ['the current period', 0, true],
    ['an older period', 1, false],
  ] as const)('a correction of %s: says whether it closes the report', async (_, at, closes) => {
    const older = period({
      id: id(9),
      from: '2025-01-01',
      validFrom: '2024-12-31T14:00:00Z',
      validTo: '2026-01-11T14:00:00Z',
    });
    mount(view({ report, periods: [period(), older] }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Fix:/ })[at]!);
    fireEvent.change(screen.getByLabelText(/date/i), { target: { value: '2026-01-05' } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REASON } });
    call.mockResolvedValueOnce(ok({ id: id(50), mediaType: 'application/pdf', byteSize: 1000 }));
    await addFile();
    await screen.findByText(/letter\.pdf/);
    call.mockResolvedValueOnce(
      ok({
        draftId: id(60),
        subject: 's',
        expiresAt: '',
        ordersAffected: 0,
        registerDiffers: false,
      }),
    );
    press('Next');
    await screen.findByTestId('tax-effect');
    expect(call.mock.lastCall?.[2]).toMatchObject({ kind: 'correct', reportId: report.id });
    const said = screen.queryByText(/closes the seller's open report as not accepted/);
    expect(said !== null).toBe(closes);
  });

  it('offers to fix the start when the register agreed from a later day', () => {
    const current = answer({ registered: true, from: '2026-12-26', state: 'settled' });
    mount(view({ answer: current, report: { ...report, status: 'matched' } }));
    expect(screen.queryByRole('button', { name: 'Turn down' })).toBeNull();
    press('Fix start date');
    const dialog = within(screen.getByRole('dialog', { name: 'Fix GST status' }));
    expect(dialog.getByLabelText<HTMLInputElement>('Start date').value).toBe('2026-12-20');
  });

  it('confirms the answer in force, or records the first one, as the seller reported it', () => {
    mount(view({ report: { ...report, registered: false, effectiveFrom: null } }));
    press('Review report');
    expect(screen.getByRole('dialog', { name: "Confirm the seller's GST answer" })).toBeTruthy();
    cleanup();
    mount(view({ answer: null, periods: [], report }));
    press('Review report');
    const first = within(screen.getByRole('dialog', { name: 'Record GST status' }));
    expect(first.getByRole<HTMLInputElement>('radio', { name: 'Registered' }).checked).toBe(true);
  });

  it('turns the report down only with a reason, at the version that was read', async () => {
    call.mockResolvedValue({ ok: true, status: 204, body: null });
    mount(view({ report }));
    press('Turn down');
    const dialog = within(screen.getByRole('dialog'));
    const confirm = () => fireEvent.click(dialog.getByRole('button', { name: 'Turn down' }));
    confirm();
    expect(dialog.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('radio', { name: 'No document arrived' }));
    confirm();
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${PATH}/report/turn-down`,
      { reportId: id(70), version: 3, refusal: 'no-document' },
      'csrf',
    );
  });

  it('asks to reload when the report ended in the meantime', async () => {
    call.mockResolvedValue(refuse(409, 'tax-report.not-open'));
    mount(view({ report }));
    press('Turn down');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: 'No document arrived' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Turn down' }));
    fireEvent.click(await dialog.findByRole('button', { name: 'Reload' }));
    expect(router.refresh).toHaveBeenCalledOnce();
  });
});
