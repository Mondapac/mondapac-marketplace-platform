// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SocialMediaPanel } from './social-media-panel.tsx';
import {
  abnValueOf,
  CODES,
  settingOf,
  socialMediaAnswerOf,
  urlValueOf,
  type SocialMediaAnswer,
} from './types.ts';

const isOn = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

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
const defaults = (): SocialMediaAnswer => ({
  settings: CODES.map((code) => row(code, code.endsWith('-enabled') ? 'off' : 'none')),
});
const mount = (initial = defaults(), canManage = true) =>
  render(wrap(<SocialMediaPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('social media answers', () => {
  it('falls back to off, no link and no ABN when the API names no row', () => {
    expect(settingOf({ settings: [] }, 'social-x-enabled')).toMatchObject({ value: 'off' });
    expect(settingOf({ settings: [] }, 'social-x-url')).toMatchObject({ value: 'none' });
    expect(settingOf({ settings: [] }, 'company-abn')).toMatchObject({ value: 'none' });
  });

  it('takes an https link on the network own host, or nothing', () => {
    expect(urlValueOf('instagram', ' https://www.instagram.com/mondapac ')).toBe(
      'https://www.instagram.com/mondapac',
    );
    expect(urlValueOf('instagram', '')).toBe('none');
    for (const typed of [
      'http://instagram.com/x',
      'https://facebook.com/x',
      'https://instagram.com.evil.example/x',
      'https://instagram.com@evil.example/',
      'https://instagram.com/a b',
      'instagram.com/x',
    ]) {
      expect(urlValueOf('instagram', typed), typed).toBeNull();
    }
    expect(urlValueOf('whatsapp', 'https://wa.me/61400000000')).toBe('https://wa.me/61400000000');
  });

  it('takes an ABN with valid check digits, typed with or without spaces', () => {
    expect(abnValueOf('51 824 753 556')).toBe('51824753556');
    expect(abnValueOf('')).toBe('none');
    for (const typed of ['51824753557', '5182475355', 'abc']) expect(abnValueOf(typed)).toBeNull();
  });

  it('refuses an answer that is not a list of rows', () => {
    expect(socialMediaAnswerOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(socialMediaAnswerOf(null)).toBeNull();
  });
});

describe('SocialMediaPanel', () => {
  it('sits under Settings › Storefront as the Social media tab', () => {
    mount();
    const tabs = screen.getByRole('navigation', { name: 'Storefront settings' });
    const current = tabs.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe('Social media');
    expect(current?.getAttribute('href')).toBe('/settings/storefront/social-media');
  });

  it('shows every network off and empty, with no save bar', () => {
    mount();
    expect(isOn(field('Show Instagram in the footer'))).toBe(false);
    expect(field('Instagram link').value).toBe('');
    expect(field('ABN').value).toBe('');
    expect(screen.getByText('Not changed yet. No network is shown in the footer.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves a switch and a link with their versions, as one all-or-nothing call', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('social-instagram-enabled', 'on', 1), request: null },
          {
            ...row('social-instagram-url', 'https://www.instagram.com/mondapac', 1),
            request: null,
          },
        ],
      },
    });
    mount();
    fireEvent.click(field('Show Instagram in the footer'));
    type('Instagram link', 'https://www.instagram.com/mondapac');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'settings/admin/social-media',
      {
        changes: [
          { code: 'social-instagram-enabled', value: 'on', expectedVersion: 0 },
          {
            code: 'social-instagram-url',
            value: 'https://www.instagram.com/mondapac',
            expectedVersion: 0,
          },
        ],
      },
      'csrf',
    );
  });

  it('clears a saved link by emptying the box (sent as none)', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('social-x-url', 'none', 2), request: null }] },
    });
    const initial = defaults();
    mount({
      settings: initial.settings.map((r) =>
        r.code === 'social-x-url' ? row('social-x-url', 'https://x.com/mondapac', 1) : r,
      ),
    });
    expect(field('X link').value).toBe('https://x.com/mondapac');
    type('X link', '');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toEqual({
      changes: [{ code: 'social-x-url', value: 'none', expectedVersion: 1 }],
    });
  });

  it('refuses a link on another network address before anything is sent', async () => {
    mount();
    type('Instagram link', 'https://www.facebook.com/mondapac');
    save();
    expect(
      await screen.findAllByText(/Enter a full https:\/\/ link on Instagram/),
    ).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses an ABN with wrong check digits and formats a saved one', async () => {
    const initial = defaults();
    mount({
      settings: initial.settings.map((r) =>
        r.code === 'company-abn' ? row('company-abn', '51824753556', 1) : r,
      ),
    });
    expect(field('ABN').value).toBe('51 824 753 556');
    type('ABN', '51 824 753 557');
    save();
    expect(await screen.findAllByText('Enter a valid 11-digit ABN.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('is read-only without the manage key', () => {
    mount(defaults(), false);
    expect(field('Show Instagram in the footer').disabled).toBe(true);
    expect(field('Instagram link').disabled).toBe(true);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('says a switch that is on without a link is hidden', () => {
    mount();
    fireEvent.click(field('Show Instagram in the footer'));
    expect(
      screen.getByText('On, but no link yet: the footer hides it until you add one.'),
    ).toBeTruthy();
  });
});
