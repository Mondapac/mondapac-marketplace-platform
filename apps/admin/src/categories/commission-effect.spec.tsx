// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CommissionEffect, CommissionEffects } from './commission-effect.tsx';

// What a move does to the commission, before the admin confirms it (ADR-0077).

const call = vi.mocked(callApi);
const page = {
  ...{ generalRateBps: 1500, maxDifferenceBps: 3000 },
  differences: [{ categoryId: 'own', differenceBps: 300 }],
  categories: [
    { id: 'plain', path: 'Pantry', effectiveBps: 0 },
    { id: 'dear', path: 'Sweets', effectiveBps: 300 },
    { id: 'cheap', path: 'Dates', effectiveBps: -200 },
    { id: 'own', path: 'Nuts', effectiveBps: 300 },
  ],
};
const show = (from: string, to: string | null, over: { mayView?: boolean; keepsOwn?: boolean }) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CommissionEffects mayView={over.mayView ?? true}>
        <CommissionEffect from={from} to={to} keepsOwn={over.keepsOwn ?? false} />
      </CommissionEffects>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  call.mockReset();
  call.mockResolvedValue({ ok: true, status: 200, body: page } as ApiResult<unknown>);
});
afterEach(cleanup);

describe('CommissionEffect', () => {
  it('says that a higher commission waits for 30 days, and a lower one does not', async () => {
    show('cheap', 'dear', {});
    expect((await screen.findByTestId('commission-effect')).textContent).toMatch(
      /goes from 13% to 18%.* at least 30 days after the move\. Until then they pay 13%/,
    );
    cleanup();
    // The top of the tree has no points.
    show('dear', null, {});
    expect((await screen.findByTestId('commission-effect')).textContent).toMatch(
      /goes from 18% to 15% for new orders, as soon as they move/,
    );
  });

  it('says nothing when the commission stays, also of a category with points of its own', async () => {
    const { container } = show('dear', 'own', {});
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    cleanup();
    const moved = show('own', 'cheap', { keepsOwn: true });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe('');
    expect(moved.container.textContent).toBe('');
  });

  it('announces the answer in a region that was there before it', async () => {
    const { container } = show('cheap', 'dear', {});
    const region = container.querySelector('[role="status"]');
    expect(region?.textContent).toBe('');
    const effect = await screen.findByTestId('commission-effect');
    expect(region?.contains(effect)).toBe(true);
  });

  it('asks nothing for an admin who may not see the commission', () => {
    const { container } = show('cheap', 'dear', { mayView: false });
    expect(call).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('says so when the commission cannot be read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'x' } });
    show('cheap', 'dear', {});
    expect(await screen.findByText(/couldn't check whether the commission changes/)).toBeTruthy();
  });
});
