// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import type { ActivityOption, SellerActivities } from './activities-types.ts';
import { SellerActivitiesCard } from './seller-activities-card.tsx';
import { SellerEditForm } from './seller-edit-form.tsx';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const A1 = '0190a000-0000-7000-8000-0000000000b1';
const A2 = '0190a000-0000-7000-8000-0000000000b2';
const A3 = '0190a000-0000-7000-8000-0000000000b3';
const options: ActivityOption[] = [
  { id: A1, name: 'Butcher', active: true },
  { id: A2, name: 'Grocer', active: true },
  { id: A3, name: 'Bakery', active: false },
];
const seller = (over: Partial<SellerActivities> = {}): SellerActivities => ({
  mainActivityId: A1,
  extraActivityIds: [A2],
  lastChange: null,
  ...over,
});

const mount = (initial: SellerActivities, canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerEditForm order={['activities']} page="Seller">
        <SellerActivitiesCard
          sellerId={SELLER}
          initial={initial}
          activities={options}
          canEdit={canEdit}
          csrfToken="csrf"
        />
      </SellerEditForm>
    </NextIntlClientProvider>,
  );

/** Save on the page's bar, then the one confirm. */
const pressSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
async function saveAll() {
  pressSave();
  fireEvent.click(await screen.findByRole('button', { name: 'Save 1 part' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('SellerActivitiesCard', () => {
  it('names the main and the other activities', () => {
    mount(seller());
    expect(screen.getByText('Butcher')).toBeTruthy();
    expect(screen.getByText('Grocer')).toBeTruthy();
    expect(screen.getByText('Other activities:')).toBeTruthy();
  });

  it('says so when no activity is set, and shows an unknown id without a name', () => {
    mount(seller({ mainActivityId: null, extraActivityIds: [] }));
    expect(screen.getByText('No activity set yet.')).toBeTruthy();
    cleanup();
    mount(seller({ mainActivityId: 'unlisted', extraActivityIds: [] }));
    expect(screen.getByText('Unknown activity')).toBeTruthy();
  });

  it('shows the last change with its reason', () => {
    mount(
      seller({ lastChange: { changedBy: 'x', changedAt: '2026-11-01T00:00:00Z', reason: 'Fix' } }),
    );
    expect(screen.getByText(/Reason: Fix/)).toBeTruthy();
  });

  describe('what the seller asked for', () => {
    const asked = (main: string, extras: string[] = []) => ({
      mainActivityId: main,
      extraActivityIds: extras,
      requestedAt: '2026-11-28T00:00:00Z',
    });

    it('shows the request beside a seller with no activity, and nothing is saved by looking', () => {
      mount(seller({ mainActivityId: null, extraActivityIds: [], requested: asked(A2, [A1]) }));
      expect(screen.getByText('Asked for by the seller')).toBeTruthy();
      expect(screen.getByText('Grocer')).toBeTruthy();
      expect(screen.getByText(/takes effect when you approve the application/)).toBeTruthy();
      expect(call).not.toHaveBeenCalled();
    });

    it('promises nothing at approval when the seller already carries another set', () => {
      mount(seller({ mainActivityId: A1, extraActivityIds: [], requested: asked(A2) }));
      expect(screen.getByText(/takes effect only when you use it here/)).toBeTruthy();
      expect(screen.queryByText(/takes effect when you approve/)).toBeNull();
    });

    it('hides the request once the seller carries exactly that set', () => {
      mount(seller({ mainActivityId: A1, extraActivityIds: [A2], requested: asked(A1, [A2]) }));
      expect(screen.queryByText('Asked for by the seller')).toBeNull();
    });

    it('has no request block when the seller asked for nothing', () => {
      mount(seller({ requested: null }));
      expect(screen.queryByText('Asked for by the seller')).toBeNull();
    });

    it('starts the edit from the request with a reason ready, and saves it with the code', async () => {
      call.mockResolvedValue({
        ok: true,
        status: 200,
        body: { mainActivityId: A2, extraActivityIds: [A1], changed: true },
      });
      mount(seller({ mainActivityId: null, extraActivityIds: [], requested: asked(A2, [A1]) }));
      fireEvent.click(screen.getByRole('button', { name: 'Use what the seller asked for' }));
      expect(screen.getByLabelText<HTMLInputElement>(/Reason for the change/).value).toBe(
        'Confirmed what the seller asked for at sign-up',
      );
      await saveAll();
      await waitFor(() => expect(call).toHaveBeenCalled());
      expect(call).toHaveBeenCalledWith(
        'PUT',
        `sellers/admin/${SELLER}/business-activities`,
        {
          mainActivityId: A2,
          extraActivityIds: [A1],
          reason: 'Confirmed what the seller asked for at sign-up',
        },
        'csrf',
      );
    });

    it('shows the request without the button to a viewer who cannot change activities', () => {
      mount(seller({ mainActivityId: null, extraActivityIds: [], requested: asked(A2) }), false);
      expect(screen.getByText('Asked for by the seller')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Use what the seller asked for' })).toBeNull();
    });
  });

  it('has no edit button without the manage key', () => {
    mount(seller(), false);
    expect(screen.queryByRole('button', { name: 'Change activities' })).toBeNull();
  });

  it('shows no save bar until the edit changes something', () => {
    mount(seller());
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: 'x' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('asks for a reason before it calls the API', async () => {
    // The inactive activity drops from the form, so the edit changes the set.
    mount(seller({ extraActivityIds: [A3] }));
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    pressSave();
    expect(await screen.findByText('Give a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('replaces the set with a reason and shows the result', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { mainActivityId: A1, extraActivityIds: [], changed: true },
    });
    mount(seller());
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: 'Seller asked' },
    });
    await saveAll();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `sellers/admin/${SELLER}/business-activities`,
      { mainActivityId: A1, extraActivityIds: [A2], reason: 'Seller asked' },
      'csrf',
    );
    expect(await screen.findByText(/Reason: Seller asked/)).toBeTruthy();
  });

  it('stays quiet when the admin closes the code dialog', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } });
    mount(seller());
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: 'x' } });
    await saveAll();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a refusal in words', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 400, code: 'validation.failed' } });
    mount(seller());
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: 'x' } });
    await saveAll();
    expect(await screen.findByText(/no longer available|not available any more/)).toBeTruthy();
  });

  it('starts the edit form without an inactive activity the seller carries', async () => {
    mount(seller({ extraActivityIds: [A3] }));
    fireEvent.click(screen.getByRole('button', { name: 'Change activities' }));
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: 'x' } });
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { mainActivityId: A1, extraActivityIds: [], changed: false },
    });
    await saveAll();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toEqual({
      mainActivityId: A1,
      extraActivityIds: [],
      reason: 'x',
    });
  });

  it('explains the missing edit button when the names could not be loaded', () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerActivitiesCard
          sellerId={SELLER}
          initial={seller()}
          activities={[]}
          canEdit={false}
          editNote
          csrfToken="csrf"
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  });
});
