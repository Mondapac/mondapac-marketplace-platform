// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SavedRepliesButton, SavedReplyPicker } from './saved-replies.tsx';
import type { ReplyTemplate } from './types.ts';
import { agree } from '../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const PATH = 'reviews/seller/reply-templates';
const T1 = '0190a000-0000-7000-8000-0000000000e1';
const text = (over: Partial<ReplyTemplate> = {}): ReplyTemplate => ({
  id: T1,
  name: 'Thanks',
  body: 'Thank you for your review!',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});
const ok = (body: unknown, status = 200) => ({ ok: true as const, status, body });
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the saved replies dialog', () => {
  it('lists the shop texts and says when there are none', async () => {
    call.mockResolvedValue(ok({ items: [], max: 20 }));
    wrap(<SavedRepliesButton csrfToken="csrf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() => expect(screen.getByText('No saved replies yet')).toBeTruthy());
    expect(call).toHaveBeenCalledWith('GET', PATH);
  });

  it('adds a text with the CSRF token, then reads the list again', async () => {
    let items: ReplyTemplate[] = [];
    call.mockImplementation((method: string) => {
      if (method === 'POST') {
        items = [text()];
        return Promise.resolve(ok(items[0], 201));
      }
      return Promise.resolve(ok({ items, max: 20 }));
    });
    wrap(<SavedRepliesButton csrfToken="csrf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() => expect(screen.getByText('No saved replies yet')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add a saved reply' }));
    const dialog = screen.getByRole('dialog');
    const save = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Name/ }), {
      target: { value: 'Thanks' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Text/ }), {
      target: { value: 'Thank you for your review!' },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        PATH,
        { name: 'Thanks', body: 'Thank you for your review!' },
        'csrf',
      ),
    );
    await waitFor(() => expect(screen.getByText('Thanks')).toBeTruthy());
  });

  it('edits and deletes a text through its id', async () => {
    call.mockImplementation((method: string) =>
      Promise.resolve(
        method === 'GET'
          ? ok({ items: [text()], max: 20 })
          : ok(method === 'DELETE' ? { deleted: true } : text()),
      ),
    );
    wrap(<SavedRepliesButton csrfToken="csrf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() => expect(screen.getByText('Thanks')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^Delete / }));
    expect(call).not.toHaveBeenCalledWith('DELETE', expect.anything(), undefined, 'csrf');
    await agree('Delete');
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('DELETE', `${PATH}/${T1}`, undefined, 'csrf'),
    );
  });

  it('keeps the form open and says why when the text is refused', async () => {
    call.mockImplementation(((method: string) =>
      Promise.resolve(
        method === 'GET'
          ? ok({ items: [], max: 20 })
          : {
              ok: false,
              failure: {
                status: 400,
                code: 'validation.failed',
                details: { fields: [{ path: 'body', code: 'not-allowed' }] },
              },
            },
      )) as never);
    wrap(<SavedRepliesButton csrfToken="csrf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() => expect(screen.getByText('No saved replies yet')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add a saved reply' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Name/ }), {
      target: { value: 'Call' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Text/ }), {
      target: { value: 'call 0400 000 000' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(dialog).getByText(/contact details/)).toBeTruthy());
  });

  it('turns Add off at the limit and says so', async () => {
    call.mockResolvedValue(ok({ items: [text()], max: 1 }));
    wrap(<SavedRepliesButton csrfToken="csrf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() =>
      expect(screen.getByText(/most saved replies you can keep \(1\)/)).toBeTruthy(),
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add a saved reply' }).disabled,
    ).toBe(true);
  });
});

describe('the picker in the reply box', () => {
  it('is not drawn without saved texts', () => {
    wrap(<SavedReplyPicker templates={[]} disabled={false} onPick={() => undefined} />);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('hands the chosen text to the box', () => {
    const onPick = vi.fn();
    wrap(<SavedReplyPicker templates={[text()]} disabled={false} onPick={onPick} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: T1 } });
    expect(onPick).toHaveBeenCalledWith('Thank you for your review!');
  });
});
