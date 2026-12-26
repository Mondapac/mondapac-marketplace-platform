// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { decisionProblemOf } from './decision-errors.ts';
import { DecisionPanel } from './decision-panel.tsx';
import type { ReviewRegister } from './review-types.ts';
import { expectNoToast, expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
/** Every call but the checklist read (phase 5), which `checklist` answers. */
const post = vi.fn<(...args: Parameters<typeof callApi>) => Promise<unknown>>();
const MAIN = {
  activityId: 'a1',
  code: 'butcher',
  name: 'Butcher',
  active: true,
  main: true,
  items: [],
};
const EXTRA = { ...MAIN, activityId: 'a2', code: 'bakery', name: 'Bakery', main: false };
const ASSIGNED = { source: 'assigned', activities: [MAIN], required: 0 };
let checklist: unknown = ASSIGNED;
const ITEM_A = '0190a000-0000-7000-8000-0000000000c1';
const ITEM_B = '0190a000-0000-7000-8000-0000000000c2';
/** The Yes, approve button once the checklist is read. */
async function yesButton(): Promise<HTMLButtonElement> {
  await screen.findByText('Yes, approve');
  await waitFor(() => expect(screen.queryByText('Loading the review checklist…')).toBeNull());
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, approve' });
}
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const REVISION = '0190a000-0000-7000-8000-0000000000b1';

const register = (over: Partial<ReviewRegister> = {}): ReviewRegister => ({
  lookup: 'none',
  state: 'not-performed',
  mismatches: [],
  staleReason: null,
  checkedAt: null,
  blocksApproval: false,
  manualCheck: null,
  ...over,
});

function mount(
  props: Partial<Parameters<typeof DecisionPanel>[0]> = {},
  reg: ReviewRegister = register(),
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DecisionPanel
        sellerId={SELLER}
        revisionId={REVISION}
        register={reg}
        decisionInProgress={false}
        canDecide
        canCheck
        csrfToken="csrf"
        {...props}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  checklist = ASSIGNED;
  call.mockImplementation(((...args: Parameters<typeof callApi>) =>
    args[0] === 'GET' && args[1].includes('/review/checklist')
      ? Promise.resolve({ ok: true, status: 200, body: checklist })
      : post(...args)) as typeof callApi);
});
afterEach(cleanup);

describe('DecisionPanel', () => {
  it('approves the revision it was shown after one confirmation and re-reads the page', async () => {
    post.mockResolvedValue({ ok: true, status: 200, body: { decision: 'approved' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(await yesButton());
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      'POST',
      `sellers/admin/${SELLER}/review/approve`,
      { revisionId: REVISION },
      'csrf',
    );
    await expectToast('Application approved.');
  });

  it('says the decision is settling on a 202', async () => {
    post.mockResolvedValue({ ok: true, status: 202, body: { decision: 'in-progress' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(await yesButton());
    // A receipt with an instruction stays in the page; no toast repeats it.
    expect(await screen.findByText(/being settled/)).toBeTruthy();
    expectNoToast();
    expectNoToast('info');
  });

  it('turns Approve off while the register blocks it, and explains why', () => {
    mount({}, register({ blocksApproval: true }));
    expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/Approval is blocked/)).toBeTruthy();
  });

  it('turns Approve off while the GST answer differs, and names who can settle it', () => {
    mount({}, { ...register(), taxHold: true });
    expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/have a Platform Administrator confirm/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open GST' })).toBeNull();
    cleanup();
    mount({ canSettleTax: true }, { ...register(), taxHold: true });
    expect(screen.getByRole('link', { name: 'Open GST' }).getAttribute('href')).toBe('#gst');
  });

  it('turns every button off while a decision is in flight', () => {
    mount({ decisionInProgress: true });
    for (const name of ['Approve', 'Ask for changes', 'Reject', 'Record check']) {
      expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(true);
    }
  });

  describe('Ask for changes', () => {
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Ask for changes' }));
    const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send to seller' }));
    const choose = (part: string, value: string) =>
      fireEvent.change(screen.getByLabelText(`Reason for ${part}`), { target: { value } });
    const write = (part: string, value: string) =>
      fireEvent.change(screen.getByLabelText(new RegExp(`^Note about ${part}`)), {
        target: { value },
      });

    it('sends the ticked parts with their reasons and notes for the revision shown', async () => {
      post.mockResolvedValue({ ok: true, status: 200, body: { status: 'changes-requested' } });
      mount();
      open();
      // Ticked in another order than the form's.
      tick('Operating address');
      choose('Operating address', 'incomplete');
      write('Operating address', '  The street number is missing. ');
      tick('Store name');
      choose('Store name', 'unclear');
      tick('Phone');
      tick('Phone');
      send();
      await waitFor(() => expect(router.refresh).toHaveBeenCalled());
      expect(post.mock.calls).toEqual([
        [
          'POST',
          `sellers/admin/${SELLER}/review/request-changes`,
          {
            revisionId: REVISION,
            changes: [
              { part: 'store-name', reason: 'unclear' },
              {
                part: 'address',
                reason: 'incomplete',
                note: 'The street number is missing.',
              },
            ],
          },
          'csrf',
        ],
      ]);
      await expectToast('Changes requested. The seller gets an email.');
      expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    });

    it('stays usable while the register or the GST answer holds the approval', () => {
      mount({}, { ...register({ blocksApproval: true }), taxHold: true });
      expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true);
      expect(screen.getByRole('button', { name: 'Ask for changes' }).hasAttribute('disabled')).toBe(
        false,
      );
    });

    it('offers no reason for the business number but the one that names no other holder', async () => {
      post.mockResolvedValue({ ok: true, status: 200, body: {} });
      mount();
      open();
      expect(
        screen.getByText(/never say that another seller has the business number/),
      ).toBeTruthy();
      tick('Business number');
      expect(screen.queryByLabelText('Reason for Business number')).toBeNull();
      expect(screen.getByText(/We couldn't confirm that this number belongs/)).toBeTruthy();
      send();
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0]![2]).toEqual({
        revisionId: REVISION,
        changes: [{ part: 'identifier', reason: 'not-confirmed' }],
      });
    });

    it('says what is missing, moves the focus there and sends nothing', () => {
      mount();
      open();
      send();
      expect(screen.getByRole('alert').textContent).toBe('Tick at least one thing to change.');
      expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Store name' }));
      tick('Store name');
      expect(screen.queryByRole('alert')).toBeNull();
      // A part is judged when Send is pressed, not while it is being filled in.
      expect(screen.queryByText('Choose a reason.')).toBeNull();
      send();
      expect(screen.getByText('Choose a reason.')).toBeTruthy();
      choose('Store name', 'other');
      expect(screen.queryByText(/^Write a note/)).toBeNull();
      send();
      expect(screen.getByText(/^Write a note/)).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByLabelText(/^Note about Store name/));
      expect(post).not.toHaveBeenCalled();
    });

    it('keeps the focus where the reviewer is while the other parts are still incomplete', () => {
      mount();
      open();
      tick('Store name');
      tick('Phone');
      send();
      const phone = screen.getByLabelText('Reason for Phone');
      phone.focus();
      choose('Phone', 'incorrect');
      expect(document.activeElement).toBe(phone);
      expect(screen.getAllByText('Choose a reason.')).toHaveLength(1);
    });

    it('marks the note the API refused, until it is changed, and keeps what was typed', async () => {
      post.mockResolvedValue({
        ok: false,
        failure: {
          status: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'changes.1.note', code: 'characters' }] },
        },
      });
      mount();
      open();
      tick('Store name');
      choose('Store name', 'unclear');
      tick('Phone');
      choose('Phone', 'incorrect');
      write('Phone', 'bad text');
      send();
      expect(await screen.findByText('Use plain text of up to 500 characters.')).toBeTruthy();
      const note = screen.getByLabelText<HTMLTextAreaElement>(/^Note about Phone/);
      expect(note.value).toBe('bad text');
      // The focus moves in an effect after the message is drawn.
      await waitFor(() => expect(document.activeElement).toBe(note));
      write('Phone', 'good text');
      expect(screen.queryByText('Use plain text of up to 500 characters.')).toBeNull();
    });

    it('offers to read the application again when it changed meanwhile', async () => {
      post.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
      mount();
      open();
      tick('Phone');
      choose('Phone', 'incorrect');
      send();
      // Beside the buttons, once: the form is long.
      const problem = await screen.findByText(/This application changed after this page/);
      expect(problem.closest('form')).toBe(
        screen.getByRole('button', { name: 'Send to seller' }).closest('form'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Read the application again' }));
      expect(router.refresh).toHaveBeenCalled();
    });
  });

  it('rejects only with a reason, trimmed, and sends it with the revision', async () => {
    post.mockResolvedValue({ ok: true, status: 200, body: { decision: 'rejected' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const submit = screen.getByRole('button', { name: 'Reject application' });
    expect(submit.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: ' ABN not active ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      'POST',
      `sellers/admin/${SELLER}/review/reject`,
      { revisionId: REVISION, reason: 'ABN not active' },
      'csrf',
    );
  });

  it('records a manual check with the chosen outcome', async () => {
    post.mockResolvedValue({ ok: true, status: 200, body: { observedOutcome: 'active' } });
    mount();
    const record = screen.getByRole('button', { name: 'Record check' });
    expect(record.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('What the register shows'), {
      target: { value: 'active' },
    });
    fireEvent.click(record);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      'PUT',
      `sellers/admin/${SELLER}/review/manual-register-check`,
      { revisionId: REVISION, observedOutcome: 'active' },
      'csrf',
    );
    await expectToast('Manual check recorded.');
  });

  it('shows the spinner only on Record check, not on an open approve confirmation', async () => {
    let resolve: (value: never) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await yesButton();
    fireEvent.change(screen.getByLabelText('What the register shows'), {
      target: { value: 'active' },
    });
    const record = screen.getByRole('button', { name: 'Record check' });
    fireEvent.click(record);
    await waitFor(() => expect(record.getAttribute('aria-busy')).toBe('true'));
    const yes = screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, approve' });
    expect(yes.getAttribute('aria-busy')).toBeNull();
    expect(yes.disabled).toBe(true);
    expect(record.hasAttribute('disabled')).toBe(false);
    resolve({ ok: false, failure: { status: 503, code: 'x' } } as never);
    await waitFor(() => expect(record.getAttribute('aria-busy')).toBeNull());
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, approve' }).disabled).toBe(
      false,
    );
  });

  it('shows the recorded manual check', () => {
    mount(
      {},
      register({
        manualCheck: { observedOutcome: 'active', recordedAt: '2026-10-10T01:00:00.000Z' },
      }),
    );
    expect(screen.getByText(/Recorded: Active/)).toBeTruthy();
  });

  it('keeps the confirmation open and offers a re-read when the revision is stale', async () => {
    post.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'review.not-current-revision' },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(await yesButton());
    expect(await screen.findByText(/changed the application/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read the application again' }));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('hides the decision buttons without the approve permission', () => {
    mount({ canDecide: false });
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Record check' })).toBeTruthy();
  });

  it('sends a double click once', async () => {
    let resolve: (value: never) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const yes = await yesButton();
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(post).toHaveBeenCalledTimes(1);
    resolve({ ok: false, failure: { status: 503, code: 'x' } } as never);
    expect(await screen.findByText(/could not be sent/)).toBeTruthy();
  });

  it('names what the seller asked for before Approve is pressed, and sends it with the approval', async () => {
    checklist = { source: 'requested', activities: [MAIN, EXTRA], required: 0 };
    post.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount();

    expect(
      await screen.findByText(
        'Approving also sets the business activities the seller asked for: Butcher (main), Bakery.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(await yesButton());

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        'POST',
        `sellers/admin/${SELLER}/review/approve`,
        {
          revisionId: REVISION,
          requestedActivities: { mainActivityId: 'a1', extraActivityIds: ['a2'] },
        },
        'csrf',
      ),
    );
  });

  it.each([
    [{ source: 'none', activities: [], required: 0 }, /the seller has not asked for one/],
    [
      { source: 'requested', activities: [MAIN, { ...EXTRA, active: false }], required: 0 },
      /asked for Butcher \(main\), Bakery, but not every one/,
    ],
  ])(
    'turns Approve off without activities to set, says why and leads there',
    async (read, line) => {
      checklist = read;
      mount();

      expect(await screen.findByText(line)).toBeTruthy();
      const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' });
      expect(button.disabled).toBe(true);
      expect(
        document.getElementById(button.getAttribute('aria-describedby')!)?.textContent,
      ).toMatch(line);
      expect(
        screen.getByRole('link', { name: 'Open Business activities' }).getAttribute('href'),
      ).toBe(`/sellers/${SELLER}?tab=selling`);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(
        false,
      );
    },
  );

  it('says so when the seller asked for another set than the one an approval keeps', async () => {
    checklist = { source: 'assigned', requestDiffers: true, activities: [MAIN], required: 0 };
    mount();
    expect(await screen.findByText(/asked for other business activities than these/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(false);
    expect(screen.getByRole('link', { name: 'Open Business activities' })).toBeTruthy();
  });

  it('asks for every checklist item before approving, and sends their ids (phase 5)', async () => {
    checklist = {
      required: 2,
      activities: [
        {
          activityId: 'a1',
          code: 'butcher',
          name: 'Butcher',
          active: true,
          main: true,
          items: [
            { id: ITEM_A, text: 'Food business registration seen', ticked: null },
            { id: ITEM_B, text: 'Cold room photo seen', ticked: null },
          ],
        },
      ],
    };
    post.mockResolvedValue({ ok: true, status: 200, body: { decision: 'approved' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const yes = await yesButton();
    expect(screen.getByText('0 of 2 ticked')).toBeTruthy();
    expect(yes.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Food business registration seen' }));
    expect(yes.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Cold room photo seen' }));
    expect(yes.disabled).toBe(false);
    fireEvent.click(yes);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      'POST',
      `sellers/admin/${SELLER}/review/approve`,
      { revisionId: REVISION, checklistItemIds: [ITEM_A, ITEM_B] },
      'csrf',
    );
  });

  it('reads the checklist again when it changed meanwhile, and cannot approve without it', async () => {
    checklist = {
      required: 1,
      activities: [
        {
          activityId: 'a1',
          code: 'butcher',
          name: null,
          active: false,
          main: false,
          items: [{ id: ITEM_A, text: 'Licence seen', ticked: null }],
        },
      ],
    };
    post.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'review.checklist-changed' },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await yesButton();
    expect(screen.getByText('Inactive')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Licence seen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, approve' }));
    expect(await screen.findByText(/their checklist changed meanwhile/)).toBeTruthy();
    await waitFor(() =>
      expect(
        call.mock.calls.filter(([m, path]) => m === 'GET' && path.includes('/checklist')),
        // On arrival, on Approve, and after the refusal.
      ).toHaveLength(3),
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Licence seen' }).checked).toBe(
      false,
    );
  });

  it('blocks approval when the checklist cannot be read', async () => {
    call.mockImplementation((() =>
      Promise.resolve({
        ok: false,
        failure: { status: 503, code: 'access.unavailable' },
      })) as never);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/review checklist could not be loaded/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, approve' }).disabled).toBe(
      true,
    );
  });
});

describe('decisionProblemOf', () => {
  it('names the register and state refusals and flags stale screens', () => {
    expect(decisionProblemOf({ status: 409, code: 'review.register-negative' }).key).toBe(
      'sellers.decision.error.register-negative',
    );
    expect(decisionProblemOf({ status: 409, code: 'seller-access.wrong-state' }).reload).toBe(true);
    expect(decisionProblemOf({ status: 409, code: 'review.identifier-claimed' }).reload).toBe(
      false,
    );
    expect(decisionProblemOf({ status: 409, code: 'review.tax-registration-differs' })).toEqual({
      key: 'sellers.decision.error.tax-differs',
      reload: true,
      reasonInvalid: false,
      notesInvalid: [],
    });
    expect(decisionProblemOf({ status: 409, code: 'conflict.stale' })).toMatchObject({
      key: 'sellers.decision.error.stale',
      reload: true,
    });
    expect(decisionProblemOf({ status: 409, code: 'review.activity-required' })).toMatchObject({
      key: 'sellers.decision.error.activity-required',
      reload: false,
    });
    expect(decisionProblemOf({ status: 409, code: 'address.outside-service-area' })).toMatchObject({
      key: 'sellers.decision.error.outside-area',
      reload: false,
    });
    expect(
      decisionProblemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'reason', code: 'length' }] },
      }).reasonInvalid,
    ).toBe(true);
  });
});

describe('why Approve is blocked', () => {
  afterEach(cleanup);
  it('names the way out: a manual check, the register, or neither for a negative', () => {
    const blocked = { blocksApproval: true } as const;
    mount({}, register(blocked));
    expect(screen.getByText(/until a manual register check is recorded/)).toBeTruthy();
    cleanup();
    mount({}, register({ ...blocked, lookup: 'configured', state: 'unavailable' }));
    expect(screen.getByText(/Ask the register again, or record a manual check/)).toBeTruthy();
    cleanup();
    mount({}, register({ ...blocked, lookup: 'configured', state: 'negative' }));
    expect(screen.getByText(/A manual check can't change that/)).toBeTruthy();
    cleanup();
    const manualCheck = { observedOutcome: 'not-found', recordedAt: '2026-10-08T01:00:00.000Z' };
    mount({}, register({ ...blocked, lookup: 'configured', state: 'active', manualCheck }));
    expect(screen.getByText(/record a new manual check/)).toBeTruthy();
  });
});
