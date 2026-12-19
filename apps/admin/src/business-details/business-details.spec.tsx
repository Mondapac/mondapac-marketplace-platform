// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { BusinessDetailsPanel } from './business-details-panel.tsx';
import {
  abnValueOf,
  businessDetailsAnswerOf,
  CODES,
  countryValueOf,
  postcodeValueOf,
  settingOf,
  textValueOf,
  type BusinessDetailsAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const row = (code: string, value: string, version = 0, reviewed = false) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed, risk: 'low' },
});
const defaults = (reviewed = false): BusinessDetailsAnswer => ({
  settings: CODES.map((code) => row(code, 'none', 0, reviewed)),
});
const failure = (status: number, code: string) =>
  ({ ok: false, status, failure: { status, code, message: '' } }) as never;
const withRow = (code: string, value: string, version = 1): BusinessDetailsAnswer => ({
  settings: defaults().settings.map((r) => (r.code === code ? row(code, value, version) : r)),
});
const mount = (initial = defaults(), canManage = true) =>
  render(wrap(<BusinessDetailsPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('business details values', () => {
  it('falls back to none at version 0 when the API names no row', () => {
    expect(settingOf({ settings: [] }, 'business-legal-name')).toMatchObject({
      value: 'none',
      version: 0,
    });
  });

  it('trims text, folds inner spaces and refuses markup, line breaks and overlong text', () => {
    expect(textValueOf('business-legal-name', '  MONDA   PAC PTY LTD ')).toBe('MONDA PAC PTY LTD');
    expect(textValueOf('business-legal-name', '')).toBe('none');
    expect(textValueOf('business-legal-name', 'none')).toBeNull();
    expect(textValueOf('business-legal-name', '<b>x</b>')).toBeNull();
    expect(textValueOf('business-legal-name', 'A\u202EB')).toBeNull();
    expect(textValueOf('business-legal-name', 'A'.repeat(151))).toBeNull();
    expect(textValueOf('business-legal-name', 'ش'.repeat(150))).toBe('ش'.repeat(150));
    expect(textValueOf('business-trading-name', 'موندا\u200Cپک')).toBe('موندا\u200Cپک');
    expect(textValueOf('business-address-state', 'S'.repeat(31))).toBeNull();
    expect(textValueOf('business-legal-name', 'None')).toBeNull();
    expect(textValueOf('business-legal-name', '\u3164')).toBeNull();
    expect(textValueOf('business-legal-name', 'MONDA P\u0410C')).toBeNull();
    expect(textValueOf('business-address-city', 'Cafe\u0301')).toBe('Caf\u00E9');
  });

  it('takes an ABN with valid check digits, a postcode and a two-letter country', () => {
    expect(abnValueOf('51 824 753 556')).toBe('51824753556');
    expect(abnValueOf('51824753557')).toBeNull();
    expect(postcodeValueOf(' 4019 ')).toBe('4019');
    expect(postcodeValueOf('40')).toBeNull();
    expect(postcodeValueOf('sw1a 1aa')).toBe('SW1A 1AA');
    expect(postcodeValueOf('12345-67890')).toBe('12345-67890');
    expect(postcodeValueOf('none')).toBeNull();
    expect(countryValueOf('xx')).toBeNull();
    expect(countryValueOf('au')).toBe('AU');
    expect(countryValueOf('Australia')).toBeNull();
    expect(countryValueOf('')).toBe('none');
  });

  it('refuses an answer that is not a list of rows', () => {
    expect(businessDetailsAnswerOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(businessDetailsAnswerOf(null)).toBeNull();
  });
});

describe('BusinessDetailsPanel', () => {
  it('shows every field empty under Company and Address, with no save bar', () => {
    mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Business details' })).toBeTruthy();
    for (const label of [
      'Legal name',
      'Trading name',
      'ABN',
      'Street address',
      'Suburb or city',
      'State',
      'Postcode',
      'Country',
    ]) {
      expect(field(label).value).toBe('');
    }
    expect(
      screen.getByText(
        'Not set yet. The footer, search engines and emails show no company details.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves the changed fields with their versions, as one all-or-nothing call', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('business-legal-name', 'MONDA PAC PTY LTD', 1), request: null },
          { ...row('company-abn', '51824753556', 1), request: null },
          { ...row('business-address-country', 'AU', 1), request: null },
        ],
      },
    });
    mount();
    type('Legal name', ' MONDA PAC PTY LTD ');
    type('ABN', '51 824 753 556');
    type('Country', 'au');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'settings/admin/business-details',
      {
        changes: [
          { code: 'business-legal-name', value: 'MONDA PAC PTY LTD', expectedVersion: 0 },
          { code: 'company-abn', value: '51824753556', expectedVersion: 0 },
          { code: 'business-address-country', value: 'AU', expectedVersion: 0 },
        ],
      },
      'csrf',
    );
  });

  it('clears a saved field by emptying the box (sent as none)', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('business-trading-name', 'none', 2), request: null }] },
    });
    mount(withRow('business-trading-name', 'Mondapac'));
    expect(field('Trading name').value).toBe('Mondapac');
    type('Trading name', '');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toEqual({
      changes: [{ code: 'business-trading-name', value: 'none', expectedVersion: 1 }],
    });
  });

  it('formats a saved ABN and refuses one with wrong check digits before anything is sent', async () => {
    mount(withRow('company-abn', '51824753556'));
    expect(field('ABN').value).toBe('51 824 753 556');
    type('ABN', '51 824 753 557');
    save();
    expect(await screen.findAllByText('Enter a valid 11-digit ABN.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses markup in the legal name before anything is sent', async () => {
    mount();
    type('Legal name', 'MONDA <PAC>');
    save();
    expect(
      await screen.findAllByText(
        'Use up to 150 characters, without line breaks, < > or hidden formatting characters.',
      ),
    ).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the draft and reloads on a conflict', async () => {
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'settings.conflict', message: '' },
      } as never)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: withRow('business-address-state', 'NSW', 1),
      });
    mount();
    type('State', 'QLD');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(field('State').value).toBe('QLD');
  });

  it('treats a lower-case country equal to the saved one as no change', () => {
    mount(withRow('business-address-country', 'AU'));
    type('Country', 'au');
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('asks a note where the Market reviews the area, and says when the note is refused', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      status: 400,
      failure: {
        status: 400,
        code: 'validation.failed',
        message: '',
        details: { fields: [{ path: 'note', code: 'range' }] },
      },
    } as never);
    mount(defaults(true));
    type('State', 'QLD');
    save();
    expect(
      await screen.findByText('Write a note for the reviewers (1 to 500 characters).'),
    ).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('Note for reviewers', 'Registered office moved.');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toEqual({
      changes: [{ code: 'business-address-state', value: 'QLD', expectedVersion: 0 }],
      note: 'Registered office moved.',
    });
    expect(
      await screen.findByText('The note was refused. Write 1 to 500 characters.'),
    ).toBeTruthy();
  });

  it.each([
    [403, 'access.denied', "You don't have permission to change these details."],
    [403, 'access.acting-as-refused', "You can't change settings while acting as someone else."],
    [429, 'request.throttled', 'Too many attempts. Wait a moment and try again.'],
    [503, 'service.unavailable', "The service isn't available right now. Try again."],
  ])('shows the %s %s answer as a banner', async (status, code, text) => {
    call.mockResolvedValueOnce(failure(status, code));
    mount();
    type('State', 'QLD');
    save();
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('keeps the draft when the two-step dialog is cancelled', async () => {
    call.mockResolvedValueOnce(failure(0, 'step-up.cancelled'));
    mount();
    type('State', 'QLD');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(field('State').value).toBe('QLD');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends the admin to the session-ended page on 401', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    call.mockResolvedValueOnce(failure(401, 'session.invalid'));
    mount();
    type('State', 'QLD');
    save();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });

  it('is read-only without the manage key', () => {
    mount(defaults(), false);
    expect(field('Legal name').disabled).toBe(true);
    expect(field('Country').disabled).toBe(true);
    expect(screen.getByText('You can view these details but not change them.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
