// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ModuleForm, type FieldCodes } from './module-form.tsx';
import { blankConfig, configOf } from './module-schema.ts';

const call = vi.mocked(callApi);
const CLUB = {
  id: 'club',
  name: 'Club',
  audience: 'buyer',
  status: 'off',
  plans: [
    { id: 'bronze', name: 'Bronze', published: true },
    { id: 'silver', name: 'Silver', published: true },
    { id: 'gold', name: 'Gold', published: false },
  ],
  benefits: [],
};
const SELLING = {
  id: 'selling',
  name: 'Seller plans',
  audience: 'seller',
  status: 'on',
  plans: [{ id: 'starter', name: 'Starter', published: true }],
  benefits: ['assistant.seller', 'catalog.photo-studio', 'future.thing'],
};
const answer = (programs: unknown) =>
  call.mockResolvedValue({ ok: true, status: 200, body: { programs } });

function mount(
  module: string,
  start: Record<string, unknown> = blankConfig(module),
  errors: FieldCodes = new Map(),
) {
  const seen = vi.fn<(config: Record<string, unknown>) => void>();
  function Harness() {
    const [draft, setDraft] = useState(start);
    return (
      <ModuleForm
        module={module}
        draft={draft}
        errors={errors}
        onChange={(next) => {
          setDraft(next);
          seen(configOf(next));
        }}
      />
    );
  }
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Harness />
    </NextIntlClientProvider>,
  );
  return () => seen.mock.calls.at(-1)?.[0];
}
const program = () => screen.findByLabelText<HTMLSelectElement>('Program');
const options = (select: HTMLSelectElement) => [...select.options].map((entry) => entry.text);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));

beforeEach(() => {
  answer([CLUB, SELLING]);
});
afterEach(() => {
  cleanup();
  call.mockReset();
});

describe('the plan module forms', () => {
  it('plan cards: a program, its plans in an order, a recommended one', async () => {
    const last = mount('plan-cards');
    const select = await program();
    expect(call).toHaveBeenCalledWith('GET', 'storefront/admin/plan-programs');
    expect(options(select)).toEqual(['Choose a program', 'Club (off)', 'Seller plans']);
    fireEvent.change(select, { target: { value: 'club' } });
    expect(screen.getByText(/This program is off/)).toBeTruthy();
    expect(screen.getByText(/Not published/)).toBeTruthy();
    tick('Silver');
    tick('Gold');
    press('Move Gold up');
    fireEvent.change(screen.getByLabelText('Recommended plan'), { target: { value: 'gold' } });
    expect(last()).toEqual({
      programId: 'club',
      planIds: ['gold', 'silver'],
      featuredPlanId: 'gold',
    });
    // A plan that is no longer shown cannot stay the recommended one.
    tick('Gold');
    expect(last()).toEqual({ programId: 'club', planIds: ['silver'] });
    // Another program has other plans.
    fireEvent.change(select, { target: { value: 'selling' } });
    expect(last()).toEqual({ programId: 'selling' });
  });

  it('plan comparison: the rows by name, in the program’s order', async () => {
    const last = mount('plan-comparison', { programId: 'selling' });
    await program();
    tick('Photo studio');
    tick('Seller assistant');
    expect(last()).toEqual({
      programId: 'selling',
      rows: ['assistant.seller', 'catalog.photo-studio'],
    });
    // A benefit this panel has no words for shows its key.
    expect(screen.getByRole('checkbox', { name: 'future.thing' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'differences' } });
    expect(last()).toMatchObject({ show: 'differences' });
  });

  it('my membership: buyer programs only', async () => {
    mount('my-membership');
    expect(options(await program())).toEqual(['Choose a program', 'Club (off)']);
  });

  it('plan calculator: whole numbers, both optional', async () => {
    const last = mount('plan-calculator');
    fireEvent.change(await program(), { target: { value: 'club' } });
    fireEvent.change(screen.getByLabelText(/^Number at the start/), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText(/^Highest number/), { target: { value: '30' } });
    expect(last()).toEqual({ programId: 'club', start: 4, max: 30 });
    fireEvent.change(screen.getByLabelText(/^Highest number/), { target: { value: '' } });
    expect(last()).toEqual({ programId: 'club', start: 4 });
  });

  it('keeps a program that is gone in sight, and words the refusal on the field', async () => {
    mount('plan-cards', { programId: 'retired' }, new Map([['config.programId', 'not-found']]));
    const select = await program();
    expect(select.selectedOptions[0]!.text).toBe('A program that is no longer available');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('This is no longer available. Choose another one.')).toBeTruthy();
  });

  it('offers to try again when the programs cannot be read, and keeps the other settings', async () => {
    answer(null);
    mount('plan-cards', { title: 'Plans', programId: 'club' });
    await screen.findByText('The programs could not be loaded.');
    expect(screen.getByLabelText<HTMLInputElement>(/^Title/).value).toBe('Plans');
    answer([CLUB]);
    press('Try again');
    expect((await program()).value).toBe('club');
  });

  it('asks for no program in the form of another module', () => {
    mount('banner');
    expect(call).not.toHaveBeenCalled();
  });
});
