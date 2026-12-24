// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { supportProblemOf } from './errors.ts';
import { SupportEmailCard } from './support-email-card.tsx';
import type { SupportContact } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const contact = (email: string | null, version = 0): SupportContact => ({ email, version });
const mount = (initial: SupportContact, canManage = true) =>
  render(wrap(<SupportEmailCard initial={initial} canManage={canManage} csrfToken="csrf" />));

const type = (value: string) =>
  fireEvent.change(screen.getByLabelText('Support email address'), { target: { value } });

/** One row of the Compare list: the saved and typed values, read as text. */
const compared = (label: string | RegExp) => {
  const list = screen.getByRole('list', { name: 'Changes compared' });
  const item = within(list).getByText(label).closest('li')!;
  const [saved, yours] = [...item.querySelectorAll('q')].map((q) => q.textContent);
  return { saved, yours, item };
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SupportEmailCard', () => {
  it('says so while no address is set', () => {
    mount(contact(null));
    expect(screen.getByText('No support email is set yet.')).toBeTruthy();
  });

  it('shows the current address, and no form without the manage permission', () => {
    mount(contact('help@example.com'), false);
    expect(screen.getByText('help@example.com')).toBeTruthy();
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.getByText(/^Your role can see these settings but not change them/)).toBeTruthy();
    expect(
      screen
        .queryAllByRole('button')
        .filter((b) => !b.getAttribute('aria-label')?.startsWith('About ')),
    ).toEqual([]);
    expect(screen.queryByLabelText('Support email address')).toBeNull();
  });

  it('shows the save bar only for a changed address, and Discard restores it', () => {
    mount(contact('help@example.com'));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    type('care@example.com');
    expect(screen.getByText('1 unsaved change')).toBeTruthy();
    expect(screen.getByLabelText('Support email address').className).toContain(
      'border-attention-solid',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText<HTMLInputElement>('Support email address').value).toBe(
      'help@example.com',
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves a trimmed address and shows the answer', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: contact('care@example.com', 1) });
    const success = vi.spyOn(toast, 'success').mockReturnValue('toast');
    mount(contact('help@example.com'));
    fireEvent.change(screen.getByLabelText('Support email address'), {
      target: { value: '  care@example.com ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'notifications/admin/support-contact',
      { email: 'care@example.com', expectedVersion: 0 },
      'csrf',
    );
    await waitFor(() => expect(success).toHaveBeenCalledWith('Address saved.'));
    // The toast is asked for just before React draws the saved address.
    expect(await screen.findByText('care@example.com')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('refuses a bad address before calling the API', () => {
    mount(contact('help@example.com'));
    // While the address is first typed nothing is flagged; leaving the field shows the error.
    type('plain');
    expect(screen.queryByText('Enter one valid email address.')).toBeNull();
    fireEvent.blur(screen.getByLabelText('Support email address'));
    for (const bad of [
      '',
      'plain',
      'a@b',
      'a@@b.com',
      'a b@c.com',
      'a@b.com, c@d.com',
      'su\u0070p\u043ert@x.com',
      'a?b=1@x.com',
    ]) {
      type(bad);
      // Once the field was left, the error follows each keystroke, with no Save click.
      expect(screen.getByText('Enter one valid email address.')).toBeTruthy();
      // The error is counted, and Save is off until the field is right.
      expect(screen.getByText(/1 needs fixing/)).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
        true,
      );
      // The summary at the top names the field, and its link goes to the field.
      // Before a Save press the summary is a quiet named group, not an alert.
      expect(screen.queryByRole('alert')).toBeNull();
      const summary = screen.getByRole('group', { name: /needs? fixing/ });
      expect(summary.textContent).toContain('1 setting needs fixing');
      fireEvent.click(screen.getByRole('link', { name: 'Support email address' }));
      expect(document.activeElement).toBe(screen.getByLabelText('Support email address'));
    }
    // Fixing the address takes the error and the count away at once.
    type('care@example.com');
    expect(screen.queryByText('Enter one valid email address.')).toBeNull();
    expect(screen.queryByText(/needs fixing/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      false,
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('shows a refusal and a conflict in words', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 403, code: 'access.denied' } });
    mount(contact('help@example.com'));
    type('care@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Your role cannot change the support email.')).toBeTruthy();
  });

  it('keeps the typed address after a conflict, compares, and sends the new version next', async () => {
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'notifications.conflict' },
      })
      .mockResolvedValueOnce({ ok: true, status: 200, body: contact('<b>ops</b>@example.com', 3) })
      .mockResolvedValueOnce({ ok: true, status: 200, body: contact('care2@example.com', 4) });
    mount(contact('help@example.com', 2));
    type('care@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Someone else saved these settings first')).toBeTruthy();
    expect(call).toHaveBeenNthCalledWith(
      1,
      'PUT',
      'notifications/admin/support-contact',
      { email: 'care@example.com', expectedVersion: 2 },
      'csrf',
    );
    expect(call).toHaveBeenNthCalledWith(2, 'GET', 'notifications/admin/support-contact');
    // The draft is kept; the current saved address is shown.
    expect(screen.getByLabelText<HTMLInputElement>('Support email address').value).toBe(
      'care@example.com',
    );
    expect(screen.getByText('<b>ops</b>@example.com')).toBeTruthy();
    expect(screen.getByText('1 unsaved change')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show what changed' }));
    const row = compared('Support email address');
    expect(row.saved).toBe('<b>ops</b>@example.com');
    expect(row.yours).toBe('care@example.com');
    // Text, never markup.
    expect(row.item.querySelector('b')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Hide what changed' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBeTruthy();

    type('care2@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(call).toHaveBeenNthCalledWith(
      3,
      'PUT',
      'notifications/admin/support-contact',
      { email: 'care2@example.com', expectedVersion: 3 },
      'csrf',
    );
    await waitFor(() =>
      expect(screen.queryByText('Someone else saved these settings first')).toBeNull(),
    );
  });

  it('falls back to the reload message when the re-read fails too', async () => {
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'notifications.conflict' },
      })
      .mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'x' } });
    mount(contact('help@example.com'));
    type('care@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed the address first/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Support email address').value).toBe(
      'care@example.com',
    );
  });
});

describe('supportProblemOf', () => {
  it('names a failed write', () => {
    expect(supportProblemOf({ status: 409, code: 'notifications.conflict' })).toBe('conflict');
    expect(supportProblemOf({ status: 400, code: 'validation.failed' })).toBe('invalid');
    expect(supportProblemOf({ status: 503, code: 'x' })).toBe('unavailable');
    expect(supportProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});
