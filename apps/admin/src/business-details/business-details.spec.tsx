// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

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
const row = (code: string, value: string, version = 0) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed: false, risk: 'low' },
});
const defaults = (): BusinessDetailsAnswer => ({
  settings: CODES.map((code) => row(code, 'none')),
});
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
  });

  it('takes an ABN with valid check digits, a postcode and a two-letter country', () => {
    expect(abnValueOf('51 824 753 556')).toBe('51824753556');
    expect(abnValueOf('51824753557')).toBeNull();
    expect(postcodeValueOf(' 4019 ')).toBe('4019');
    expect(postcodeValueOf('40')).toBeNull();
    expect(postcodeValueOf('SW1A 1AA')).toBe('SW1A 1AA');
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
      await screen.findAllByText('Enter at most 150 characters, with no line breaks or < >.'),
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

  it('is read-only without the manage key', () => {
    mount(defaults(), false);
    expect(field('Legal name').disabled).toBe(true);
    expect(field('Country').disabled).toBe(true);
    expect(screen.getByText('You can view these details but not change them.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
