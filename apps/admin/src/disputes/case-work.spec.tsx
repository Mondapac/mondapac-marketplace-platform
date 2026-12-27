// @vitest-environment jsdom
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import type { AnswerCheck, DisputeCaseWork, EvidencePack } from './case-types.ts';
import { DisputeTotals } from './dispute-totals.tsx';
import { EvidenceCard, stateOfAll } from './evidence-card.tsx';
import { EvidencePackView } from './evidence-pack.tsx';
import { OwnerNotesCard } from './owner-notes-card.tsx';
import { expectToast } from '../../test/toast-spy.ts';

// The work on a dispute case (accounting PR 3.1): the evidence checklist with Remind and Record
// answer, the owner and the notes, the totals above the list, and the pack to print.

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const CASE = '0190a000-0000-7000-8000-000000000d01';
const SO = '0190a000-0000-7000-8000-0000000000b1';
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const ME = '0190a000-0000-7000-8000-0000000000f1';
const OTHER = '0190a000-0000-7000-8000-0000000000f2';
const BASE = `commission-payouts/admin/disputes/${CASE}`;
const STORE = 'Cedar Lane Halal Meats';
const AT = '2026-10-20T01:00:00.000Z';

const answer = (over: Partial<AnswerCheck> = {}): AnswerCheck => ({
  sellerOrderId: SO,
  reference: 'MP-7K3D-9QXA-1',
  sellerId: SELLER,
  storeName: STORE,
  state: 'missing',
  recordedAt: null,
  body: null,
  askedAt: AT,
  remindedAt: null,
  remindAgainAt: null,
  canRemind: true,
  canRecord: true,
  ...over,
});
const work = (over: Partial<DisputeCaseWork> = {}): DisputeCaseWork => ({
  disputeId: CASE,
  canFollowUp: true,
  canOpenEvidence: true,
  owner: { accountId: null, name: null, isYou: false, version: 0 },
  notes: [],
  evidence: {
    order: { state: 'ready', paidAt: AT },
    delivery: [
      {
        sellerOrderId: SO,
        reference: 'MP-7K3D-9QXA-1',
        storeName: STORE,
        state: 'ready',
        pickup: false,
        shippedAt: AT,
        deliveredAt: AT,
        hasTracking: true,
        hasCourierRecord: true,
      },
    ],
    emails: { state: 'ready', count: 2, lastSentAt: AT },
    answers: [answer()],
  },
  ...over,
});
const evidence = (over: Partial<DisputeCaseWork['evidence']>) =>
  work({ evidence: { ...work().evidence, ...over } });
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const ok = (body: unknown, status = 200) => ({ ok: true, status, body }) as never;
const refused = (status: number, code: string) =>
  ({ ok: false, failure: { status, code } }) as never;
const changed = vi.fn();
const card = (view: DisputeCaseWork, closed = false) =>
  render(
    wrap(
      <EvidenceCard work={view} closed={closed} zone={ZONE} csrfToken="c" onChanged={changed} />,
    ),
  );
const notesCard = (view: DisputeCaseWork) =>
  render(wrap(<OwnerNotesCard work={view} zone={ZONE} csrfToken="c" onChanged={changed} />));

beforeEach(() => {
  call.mockReset();
  changed.mockReset();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('evidence checklist', () => {
  it('says what is there, naming only the proof that exists', () => {
    card(work());
    expect(screen.getByText(/^Paid 20 Oct/)).toBeTruthy();
    expect(screen.getByText(/with tracking number and courier record\.$/)).toBeTruthy();
    expect(screen.getByText(/^2 emails, last sent 20 Oct/)).toBeTruthy();
    expect(screen.getAllByText('Ready')).toHaveLength(3);
    expect(screen.getAllByText('Missing')).toHaveLength(1);
    expect(screen.getByText(/Nothing here is sent to the bank/)).toBeTruthy();
  });

  it('never calls something that could not be read missing', () => {
    card(
      evidence({
        order: { state: 'not-loaded', paidAt: null },
        delivery: null,
        emails: { state: 'not-loaded', count: 0, lastSentAt: null },
        answers: [answer({ state: 'ready', recordedAt: AT, body: 'Sent on time.' })],
      }),
    );
    expect(screen.getAllByText('Not loaded')).toHaveLength(3);
    expect(screen.getAllByText("Couldn't check this. Reload the page.")).toHaveLength(3);
    expect(screen.queryByText('Missing')).toBeNull();
  });

  it('never says that no email was sent, only that there is no record', () => {
    card(evidence({ emails: { state: 'no-record', count: 0, lastSentAt: null } }));
    expect(screen.getByText('No record')).toBeTruthy();
    expect(screen.getByText('We have no record of emails for this order.')).toBeTruthy();
  });

  it('is ready for several stores only when each store that needs it is', () => {
    expect(stateOfAll(['ready', 'missing'])).toBe('missing');
    expect(stateOfAll(['ready', 'not-needed'])).toBe('ready');
    expect(stateOfAll(['not-needed'])).toBe('not-needed');
    expect(stateOfAll([])).toBe('not-needed');
  });

  it('reminds one seller, says so and reads the case again', async () => {
    call.mockResolvedValue(ok({ remindedAt: AT }));
    card(work());
    fireEvent.click(screen.getByRole('button', { name: `Remind ${STORE}` }));
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith('POST', `${BASE}/seller-orders/${SO}/reminder`, {}, 'c');
    await expectToast(`Reminder sent to ${STORE}.`);
  });

  it('shows the 24 hour wait, and no button without the permission', () => {
    card(
      evidence({
        answers: [
          answer({ canRemind: false, remindedAt: AT, remindAgainAt: '2026-10-21T01:00:00.000Z' }),
        ],
      }),
    );
    expect(screen.getByText(/^Reminded 20 Oct.*You can remind again after 21 Oct/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Remind ${STORE}` })).toBeNull();
    cleanup();
    card(evidence({ answers: [answer({ canRemind: false, canRecord: false })] }));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('records an answer, and keeps the text when the save fails', async () => {
    card(work());
    fireEvent.click(screen.getByRole('button', { name: `Record answer from ${STORE}` }));
    const dialog = screen.getByRole('dialog', { name: "Record the seller's answer" });
    expect(dialog.textContent).toContain('Leave out contact details');
    const save = within(dialog).getByRole('button', { name: 'Record answer' });
    fireEvent.click(save);
    expect(dialog.textContent).toContain('Write the text first.');
    expect(call).not.toHaveBeenCalled();
    const field = within(dialog).getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: ' Left with the buyer. ' } });
    call.mockResolvedValueOnce(refused(503, 'commission-payouts.unavailable'));
    fireEvent.click(save);
    expect(await within(dialog).findByText('The text could not be saved. Try again.')).toBeTruthy();
    expect(field.value).toBe(' Left with the buyer. ');
    call.mockResolvedValueOnce(ok({ noteId: 'n' }, 201));
    fireEvent.click(save);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      `${BASE}/seller-orders/${SO}/answer`,
      { body: 'Left with the buyer.' },
      'c',
    );
  });
});

describe('owner and notes', () => {
  const owned = work({ owner: { accountId: OTHER, name: 'Dana Ali', isYou: false, version: 3 } });

  it('assigns the case to the admin who asks', async () => {
    call.mockResolvedValue(ok({ version: 1 }));
    notesCard(work());
    expect(screen.getByText('No owner')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Assign to me' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('PUT', `${BASE}/owner`, { owner: 'me', version: 0 }, 'c');
  });

  it('moves the focus to the heading when the used button is gone', async () => {
    call.mockResolvedValue(ok({ version: 1 }));
    const view = notesCard(work());
    const button = screen.getByRole('button', { name: 'Assign to me' });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    const mine = work({ owner: { accountId: ME, name: 'Ada', isYou: true, version: 1 } });
    view.rerender(
      wrap(<OwnerNotesCard work={mine} zone={ZONE} csrfToken="c" onChanged={changed} />),
    );
    expect(document.activeElement?.textContent).toBe('Owner');
  });

  it('asks before the owner is removed', async () => {
    call.mockResolvedValue(ok({ version: 4 }));
    notesCard(owned);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Dana Ali as owner?' });
    expect(dialog.textContent).toContain('The case will have no owner. Notes stay.');
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove owner' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('PUT', `${BASE}/owner`, { owner: null, version: 3 }, 'c');
  });

  it('chooses another admin from those who may see disputes', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET'
          ? ok({
              admins: [
                { accountId: ME, name: 'Ada', isYou: true },
                { accountId: OTHER, name: 'Dana Ali', isYou: false },
              ],
            })
          : ok({ version: 1 }),
      ),
    );
    notesCard(work());
    fireEvent.click(screen.getByRole('button', { name: 'Choose owner…' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose an owner' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save owner' }));
    expect(dialog.textContent).toContain('Choose an admin.');
    fireEvent.click(await within(dialog).findByRole('combobox', { name: /Owner/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Dana Ali' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save owner' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      `${BASE}/owner`,
      { owner: OTHER, version: 0 },
      'c',
    );
  });

  it('says when someone else changed the owner meanwhile', async () => {
    call.mockResolvedValue(refused(409, 'commission-payouts.version-conflict'));
    notesCard(work());
    fireEvent.click(screen.getByRole('button', { name: 'Assign to me' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Someone changed the owner');
    expect(changed).toHaveBeenCalled();
  });

  it('shows the newest five notes as plain text, then the older ones', () => {
    const notes = Array.from({ length: 7 }, (_, n) => ({
      noteId: `n${n}`,
      body: n === 0 ? '<b>Called</b> the buyer' : `note ${n}`,
      authorName: n === 1 ? null : 'Dana Ali',
      byYou: n === 0,
      createdAt: AT,
    }));
    notesCard(work({ notes }));
    expect(screen.getByText('<b>Called</b> the buyer')).toBeTruthy();
    expect(screen.getByText(/^You · 20 Oct/)).toBeTruthy();
    expect(screen.getByText(/^A former admin/)).toBeTruthy();
    expect(screen.queryByText('note 5')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show older notes' }));
    expect(screen.getByText('note 6')).toBeTruthy();
    expect(document.activeElement?.textContent).toContain('note 5');
  });

  it('offers no change without the permission, and tells unreadable notes from none', () => {
    notesCard(work({ canFollowUp: false, notes: null }));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('The notes could not be loaded. Reload the page.')).toBeTruthy();
    expect(screen.queryByText('No notes yet.')).toBeNull();
  });
});

describe('dispute totals', () => {
  const totals = {
    period: '90d',
    won: 3,
    lost: 1,
    winRateBps: 7500,
    amountLost: [{ amountMinor: '12500', currency: 'AUD' }],
  };

  it('shows the four figures, and reads them again for another period', async () => {
    call.mockResolvedValueOnce(ok(totals));
    render(wrap(<DisputeTotals />));
    expect(await screen.findByText('75%')).toBeTruthy();
    expect(screen.getByText('$125.00')).toBeTruthy();
    call.mockResolvedValueOnce(ok({ ...totals, won: 0, lost: 0, winRateBps: null }));
    fireEvent.click(screen.getByRole('radio', { name: '12 months' }));
    expect(await screen.findByText('No cases closed in this period.')).toBeTruthy();
    expect(call.mock.calls.map((entry) => entry[1])).toEqual([
      'commission-payouts/admin/dispute-totals?period=90d',
      'commission-payouts/admin/dispute-totals?period=12m',
    ]);
  });

  it('says once that the totals could not be read, and tries again', async () => {
    call.mockResolvedValue(refused(503, 'commission-payouts.unavailable'));
    render(wrap(<DisputeTotals />));
    expect(await screen.findByText('The totals could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '90 days' })).toBeTruthy();
    call.mockResolvedValue(ok(totals));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('75%')).toBeTruthy();
  });
});

describe('evidence pack', () => {
  const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
  const pack: EvidencePack = {
    preparedAt: AT,
    dispute: {
      disputeId: CASE,
      providerDisputeId: 'dp_1ABC',
      reason: 'product_not_received',
      amount: aud('12500'),
      openedAt: AT,
      evidenceDueBy: null,
    },
    receipt: {
      orderId: '0190a000-0000-7000-8000-0000000000a1',
      reference: 'MP-7K3D-9QXA',
      placedAt: AT,
      paidAt: AT,
      total: aud('12500'),
      tax: aud('1136'),
      storeCredit: aud('0'),
      cardAmount: aud('12500'),
      stores: [
        {
          reference: 'MP-7K3D-9QXA-1',
          storeName: STORE,
          lines: [
            {
              productName: 'Lamb shoulder',
              variantLabel: '2 kg',
              quantity: 2,
              unitPrice: aud('5750'),
              discount: aud('0'),
              amount: aud('11500'),
            },
          ],
          shipping: aud('1000'),
          shippingDiscount: aud('0'),
          tax: aud('1136'),
          total: aud('12500'),
        },
      ],
      refunds: [],
    },
    buyer: {
      displayName: 'Sam Buyer',
      email: 'sam@example.test',
      address: {
        recipient: 'Sam Buyer',
        line1: '1 Test Street',
        line2: null,
        suburb: 'Sunnybank',
        region: 'QLD',
        postcode: '4109',
        countryCode: 'AU',
      },
    },
    deliveries: [
      {
        reference: 'MP-7K3D-9QXA-1',
        storeName: STORE,
        deliveryMethod: 'scheduled',
        carrier: null,
        trackingRef: 'TRACK1',
        shippedAt: AT,
        deliveredAt: AT,
        courier: {
          fleet: 'uber_direct',
          reference: 'del_9',
          proofOfDelivery: true,
          bookedAt: AT,
          updatedAt: AT,
        },
      },
    ],
    emails: [{ kind: 'shipped', reference: 'MP-7K3D-9QXA-1', sentAt: AT }],
    sellerAnswers: [
      {
        reference: 'MP-7K3D-9QXA-1',
        storeName: STORE,
        text: 'Left with the buyer.',
        recordedAt: AT,
      },
    ],
    gaps: [],
  };
  const open = (strict = false) => {
    const view = wrap(<EvidencePackView disputeId={CASE} zone={ZONE} csrfToken="c" />);
    return render(strict ? <StrictMode>{view}</StrictMode> : view);
  };

  it('asks for the pack once, also when React runs the effect twice', async () => {
    call.mockResolvedValue(ok(pack));
    open(true);
    expect(await screen.findByText(/Order MP-7K3D-9QXA · Dispute dp_1ABC · Prepared/)).toBeTruthy();
    expect(call.mock.calls).toEqual([['POST', `${BASE}/evidence-pack`, {}, 'c']]);
    expect(screen.getByText('Lamb shoulder')).toBeTruthy();
    expect(screen.getByText('sam@example.test')).toBeTruthy();
    expect(screen.getByText('Uber Direct, booking del_9')).toBeTruthy();
    expect(screen.getByText('Order shipped')).toBeTruthy();
    expect(screen.getByText(/^Recorded by Mondapac staff/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeTruthy();
    expect(screen.queryByText(/Missing or incomplete/)).toBeNull();
  });

  it('leaves empty sections out and names the gaps on screen only', async () => {
    call.mockResolvedValue(
      ok({
        ...pack,
        buyer: null,
        deliveries: [],
        emails: [],
        sellerAnswers: [],
        gaps: ['buyer-hidden', 'delivery', 'emails', 'seller-answer', 'a-new-gap'],
      }),
    );
    open();
    const gaps = await screen.findByText(
      "Missing or incomplete: delivery proof, emails sent to the buyer, seller's answer.",
    );
    expect(gaps.closest('.print\\:hidden')).toBeTruthy();
    expect(screen.getByText(/because your role can't see them/)).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Dispute',
      'Order and receipt',
    ]);
  });

  it('prints in the light theme, and gives the dark one back', async () => {
    call.mockResolvedValue(ok(pack));
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    open();
    await screen.findByText('Lamb shoulder');
    fireEvent(window, new Event('beforeprint'));
    expect(root.getAttribute('data-theme')).toBe('light');
    fireEvent(window, new Event('afterprint'));
    expect(root.getAttribute('data-theme')).toBe('dark');
    root.removeAttribute('data-theme');
  });

  it('offers no retry when the admin opened too many records', async () => {
    call.mockResolvedValue(refused(429, 'request.throttled'));
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('many customer records');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
