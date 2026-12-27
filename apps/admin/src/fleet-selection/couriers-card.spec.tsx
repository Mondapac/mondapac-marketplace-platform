// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const guarded = vi.hoisted(() => vi.fn());
vi.mock('../step-up/step-up.tsx', () => ({
  useGuardedCall: () => guarded,
  isStepUpCancelled: (answer: { cancelled?: boolean }) => answer.cancelled === true,
}));

import { callApi } from '../api/client.ts';
import { CouriersCard } from './couriers-card.tsx';
import { courierSwitchesOf } from './couriers.ts';

// The couriers' switches on the Delivery fleets page (Connections PR 6b).

const row = (code: string, value: string, version: number, reviewed = false) => ({
  ...{ code, value, version, review: { reviewed, risk: 'high' } },
});
const answer = (...rows: object[]) => ({ settings: rows });
const NAMES: Record<string, string> = { uber_direct: 'Uber Direct', zoom2u: 'Zoom2u' };
const onChanged = vi.fn(() => Promise.resolve());

const mount = (body: object, { canManage = true, keys = [] as string[] } = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <CouriersCard
        initial={courierSwitchesOf(body)!}
        canManage={canManage}
        csrfToken="csrf"
        nameOf={(fleet) => NAMES[fleet] ?? fleet}
        bookable={(fleet) => keys.includes(fleet)}
        onChanged={onChanged}
      />
    </NextIntlClientProvider>,
  );
const toggle = (name: string) => screen.getByRole('switch', { name });
const press = (name: string) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
const OFF = answer(row('courier-uber-direct', 'off', 0), row('courier-zoom2u', 'on', 2));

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

describe('the switches of the couriers', () => {
  it('read only the couriers the answer names', () => {
    expect(courierSwitchesOf(OFF)!.map(({ fleet, on }) => [fleet, on])).toEqual([
      ['uber_direct', false],
      ['zoom2u', true],
    ]);
    expect(courierSwitchesOf({})).toBeNull();
  });

  it('ask before one is turned on, then change only that one', async () => {
    mount(OFF, { keys: ['zoom2u'] });
    fireEvent.click(toggle('Uber Direct'));
    // Nothing moves until it is saved.
    expect(toggle('Uber Direct').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/can be real and cost money/)).toBeTruthy();
    guarded.mockResolvedValue({
      ok: true,
      status: 200,
      body: answer(row('courier-uber-direct', 'on', 1)),
    });
    vi.mocked(callApi).mockResolvedValue({
      ok: true,
      status: 200,
      body: answer(row('courier-uber-direct', 'on', 1), row('courier-zoom2u', 'on', 2)),
    });
    press('Turn on');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(guarded).toHaveBeenCalledWith(
      'PUT',
      'settings/admin/couriers',
      { changes: [{ code: 'courier-uber-direct', value: 'on', expectedVersion: 0 }] },
      'csrf',
    );
    expect(toggle('Uber Direct').getAttribute('aria-checked')).toBe('true');
    expect(onChanged).toHaveBeenCalled();
    await expectToast('Uber Direct is on.');
  });

  it('keep the saved state when the page cannot be read again', async () => {
    mount(OFF);
    fireEvent.click(toggle('Uber Direct'));
    guarded.mockResolvedValue({ ok: true, status: 200, body: answer(row('x', 'on', 1)) });
    vi.mocked(callApi).mockResolvedValue({
      ok: false,
      failure: { status: 503, code: 'x', fields: [] },
    });
    press('Turn on');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toggle('Uber Direct').getAttribute('aria-checked')).toBe('true');
  });

  it('say when a courier is on without its keys, with the way to them', () => {
    mount(OFF);
    expect(screen.getByText(/Check its keys/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the keys of Zoom2u' }).getAttribute('href')).toBe(
      '/settings/connections/zoom2u',
    );
  });

  it('say that deliveries on their way go on, and change nothing without the code', async () => {
    mount(OFF);
    fireEvent.click(toggle('Zoom2u'));
    expect(screen.getByText(/Deliveries on their way go on/)).toBeTruthy();
    guarded.mockResolvedValue({ ok: false, cancelled: true });
    press('Turn off');
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Turn off' }),
      ).toHaveProperty('disabled', false),
    );
    expect(toggle('Zoom2u').getAttribute('aria-checked')).toBe('true');
  });

  it('ask for a note where changes are reviewed', () => {
    mount(answer(row('courier-uber-direct', 'off', 0, true)));
    fireEvent.click(toggle('Uber Direct'));
    press('Turn on');
    expect(guarded).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox').getAttribute('aria-invalid')).toBe('true');
  });

  it('show the new state when someone was first', async () => {
    mount(OFF);
    fireEvent.click(toggle('Uber Direct'));
    guarded.mockResolvedValue({ ok: false, failure: { status: 409, code: 'settings.conflict' } });
    vi.mocked(callApi).mockResolvedValue({
      ok: true,
      status: 200,
      body: answer(row('courier-uber-direct', 'on', 1)),
    });
    press('Turn on');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toggle('Uber Direct').getAttribute('aria-checked')).toBe('true');
  });

  it('are only shown to an admin who may not change them', () => {
    mount(OFF, { canManage: false });
    expect(screen.getAllByText(/can see this switch but not change it/)).toHaveLength(2);
    expect(toggle('Uber Direct')).toHaveProperty('disabled', true);
  });
});
