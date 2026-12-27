// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type * as Client from '../api/client.ts';
import { GstStatus } from './gst-status.tsx';
import { gstStatusOf, type GstAnswer, type GstReport, type GstStatusView } from './types.ts';

const mocks = vi.hoisted(() => ({ callApi: vi.fn(), refresh: vi.fn() }));
vi.mock('../api/client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  callApi: mocks.callApi,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/gst',
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
}));

const copy = messages['gst-status'];
const ZONE = 'Pacific/Pago_Pago';
const settled: GstAnswer = {
  registered: false,
  from: '2026-12-01',
  state: 'settled',
  settleBy: null,
};
const open: GstReport = {
  id: 'report-1',
  version: 4,
  registered: true,
  effectiveFrom: '2026-12-20',
  createdAt: '2026-12-27T05:00:00Z',
  status: 'open',
  refusal: null,
  closedAt: null,
};
const show = (view: Partial<GstStatusView> = {}, email = 'help@example.com') =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <GstStatus
        view={{ zone: ZONE, answer: settled, report: null, ...view }}
        today="2026-12-27"
        supportEmail={email}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const send = () => fireEvent.click(screen.getByRole('button', { name: copy.form.send }));
const failure = (status: number, code: string, details?: object) => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the GST status page of the store owner (tax section PR 4.1)', () => {
  it('shows the status in force, and a difference with its date on the seller`s own clock', () => {
    show();
    expect(screen.getByText(/^Not registered for GST since 1 Dec 2026$/)).toBeTruthy();
    expect(screen.getByText(copy.state.settled)).toBeTruthy();
    cleanup();
    show({ answer: { ...settled, state: 'differs', settleBy: '2027-01-08T05:00:00Z' } });
    expect(screen.getByText(/settle it by 7 Jan 2027/)).toBeTruthy();
    cleanup();
    show({ answer: null });
    expect(screen.getByText(copy.current.none)).toBeTruthy();
  });

  it('asks for a status, then for the day it changed, before it sends anything', () => {
    show();
    send();
    expect(screen.getByText(copy.field.choose)).toBeTruthy();
    choose(copy.form.no);
    expect(screen.queryByLabelText(copy.form.ended)).toBeNull();
    send();
    expect(screen.getByText(copy.field.unchanged)).toBeTruthy();
    choose(copy.form.yes);
    send();
    expect(screen.getByText(copy.field['date-missing'])).toBeTruthy();
    fireEvent.change(screen.getByLabelText(copy.form.started), { target: { value: '2026-12-28' } });
    send();
    expect(screen.getByText(copy.field['date-future'])).toBeTruthy();
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  it('sends a changed status with its day, and reads the page again', async () => {
    mocks.callApi.mockResolvedValue({ ok: true, status: 200, body: open });
    show();
    choose(copy.form.yes);
    fireEvent.change(screen.getByLabelText(copy.form.started), { target: { value: '2026-12-20' } });
    send();
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.callApi).toHaveBeenCalledWith(
      'POST',
      'sellers/own-tax-registration/report',
      { registered: true, effectiveFrom: '2026-12-20' },
      'csrf',
    );
  });

  it('sends the status in force without a day while it is not confirmed', async () => {
    mocks.callApi.mockResolvedValue({ ok: true, status: 200, body: open });
    show({ answer: { ...settled, state: 'not-checked' } });
    choose(copy.form.no);
    send();
    await waitFor(() => expect(mocks.callApi).toHaveBeenCalled());
    expect(mocks.callApi.mock.calls[0]?.[2]).toEqual({ registered: false });
  });

  it.each([
    [failure(429, 'tax-report.too-many'), copy.error['too-many'], false],
    [failure(409, 'conflict.stale'), copy.error.stale, true],
    [failure(503, 'sellers.unavailable'), copy.error.unavailable, false],
    [
      failure(400, 'validation.failed', { fields: [{ path: 'effectiveFrom', code: 'range' }] }),
      copy.field['date-wrong'],
      false,
    ],
  ])('says what stopped a report: %j', async (answer, text, reload) => {
    mocks.callApi.mockResolvedValue(answer);
    show();
    choose(copy.form.yes);
    fireEvent.change(screen.getByLabelText(copy.form.started), { target: { value: '1999-01-01' } });
    send();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledTimes(reload ? 1 : 0);
  });

  it('shows an open report instead of the form, and takes it back only after a question', async () => {
    mocks.callApi.mockResolvedValue({ ok: true, status: 204, body: null });
    show({
      answer: { ...settled, state: 'differs', settleBy: '2027-01-08T05:00:00Z' },
      report: open,
    });
    expect(screen.getByText('Registered for GST from 20 Dec 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.form.send })).toBeNull();
    // No text points at a form that is not there.
    expect(document.body.textContent).not.toMatch(/below/);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'mailto:help@example.com?subject=GST%20status%20of%20my%20store',
    );
    fireEvent.click(screen.getByRole('button', { name: copy['take-back'].action }));
    expect(mocks.callApi).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: copy['take-back'].confirm }),
    );
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.callApi).toHaveBeenCalledWith(
      'POST',
      'sellers/own-tax-registration/report/withdraw',
      { reportId: 'report-1', version: 4 },
      'csrf',
    );
  });

  it('explains a report the register accepted from a later day than the seller gave', () => {
    const closedAt = open.createdAt;
    const answer = { ...settled, registered: true, from: '2026-12-27' };
    show({ answer, report: { ...open, status: 'matched', closedAt } });
    expect(screen.getByText(copy.report.about['matched-later'])).toBeTruthy();
    expect(screen.getByRole('link')).toBeTruthy();
    cleanup();
    show({ answer, report: { ...open, status: 'recorded', closedAt } });
    expect(screen.getByText(copy.report.about['recorded-later'])).toBeTruthy();
    cleanup();
    show({ answer: { ...answer, from: '2026-12-20' }, report: { ...open, status: 'matched' } });
    expect(screen.getByText(copy.report.about.matched)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('gives the address while nothing is confirmed, and says that a date has passed', () => {
    show({ answer: { ...settled, state: 'not-checked' } });
    expect(screen.getByRole('link', { name: /help@example\.com/ })).toBeTruthy();
    cleanup();
    show({ answer: { ...settled, state: 'differs', settleBy: '2020-01-08T05:00:00Z' } });
    expect(screen.getByText(/It had to be settled by 7 Jan 2020/)).toBeTruthy();
  });

  it.each(['no-document', 'document-unclear', 'other-status'] as const)(
    'says why a report was not accepted and offers a new one: %s',
    (refusal) => {
      const closedAt = '2026-12-28T05:00:00Z';
      show({ report: { ...open, status: 'turned-down', refusal, closedAt } });
      expect(screen.getByText(copy.report.refusal[refusal])).toBeTruthy();
      expect(screen.getByRole('button', { name: copy.form.send })).toBeTruthy();
    },
  );

  it('does not show an answer it does not know', () => {
    const view = { zone: ZONE, answer: settled, report: open };
    expect(gstStatusOf(view)).toEqual(view);
    for (const body of [
      null,
      { zone: ZONE },
      { ...view, answer: { ...settled, state: 'new' } },
      { ...view, report: { ...open, status: 'new' } },
      { ...view, report: { ...open, status: 'turned-down', refusal: 'new' } },
    ]) {
      expect(gstStatusOf(body)).toBeNull();
    }
  });
});
