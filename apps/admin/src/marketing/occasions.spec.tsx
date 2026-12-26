// @vitest-environment jsdom
import { Toaster, toast } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';
import { callApi } from '../api/client.ts';
import { occasionBody, occasionFormOf, occasionProblems, refusedFields } from './occasion-form.ts';
import { OccasionsPage } from './occasions-page.tsx';
import { planningYear, type OccasionRow } from './types.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const call = vi.mocked(callApi);

const NOWRUZ: OccasionRow = {
  key: 'nowruz',
  name: 'Nowruz',
  when: 'Around 20 March',
  categories: ['Sweets', 'Nuts'],
  leadWeeks: 4,
  suggestedText: 'Ready for Nowruz',
  shown: true,
  version: 0,
  campaigns: 0,
  startsOn: null,
  endsOn: null,
};
const RAMADAN: OccasionRow = {
  ...NOWRUZ,
  key: 'ramadan',
  name: 'Ramadan',
  version: 3,
  campaigns: 2,
  startsOn: '2027-02-08',
  endsOn: '2027-03-09',
};
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
/** The reads answer the list; a command answers `command`. */
const answers = (command: object = { ok: true, status: 200, body: {} }, list = [NOWRUZ, RAMADAN]) =>
  call.mockImplementation((method) =>
    Promise.resolve(
      (method === 'GET'
        ? { ok: true, status: 200, body: { year: 2027, occasions: list } }
        : command) as never,
    ),
  );
const commands = () =>
  call.mock.calls.filter(([method]) => method !== 'GET').map((args) => args.slice(0, 3));
const reads = () => call.mock.calls.filter(([method]) => method === 'GET').length;

const show = (manager = true, occasions = [NOWRUZ, RAMADAN]) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <OccasionsPage
        year={2027}
        initial={{ year: 2027, occasions }}
        manager={manager}
        csrfToken="csrf-1"
      />
      <Toaster labels={messages.toast} />
    </NextIntlClientProvider>,
  );
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
const send = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));

beforeEach(() => {
  call.mockReset();
  answers();
});
afterEach(() => {
  toast.dismiss();
  cleanup();
});

describe('the Occasions page', () => {
  it('lists every occasion with its days, its campaigns and whether it is shown', () => {
    show(true, [NOWRUZ, { ...RAMADAN, shown: false }]);
    const [, nowruz, ramadan] = screen.getAllByRole('row');
    expect(nowruz!.textContent).toContain('Dates not confirmed');
    expect(ramadan!.textContent).toMatch(/8 Feb 2027 – 9 Mar 2027/);
    expect(screen.getByRole('switch', { name: 'Show Nowruz' }).ariaChecked).toBe('true');
    expect(screen.getByRole('switch', { name: 'Show Ramadan' }).ariaChecked).toBe('false');
  });

  it('gives a viewer the list with no command', () => {
    show(false);
    expect(screen.queryByRole('button', { name: /Add|Edit|Remove/ })).toBeNull();
    for (const one of screen.getAllByRole('switch')) expect(one).toHaveProperty('disabled', true);
  });

  it('hides one at once, with the terms and the version it was read at', async () => {
    show();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Ramadan' }));
    expect(screen.getByRole('switch', { name: 'Show Ramadan' }).ariaChecked).toBe('false');
    await waitFor(() => expect(reads()).toBe(1));
    expect(commands()).toEqual([
      [
        'PATCH',
        'marketing/admin/occasions/ramadan',
        {
          name: 'Ramadan',
          when: 'Around 20 March',
          categories: ['Sweets', 'Nuts'],
          leadWeeks: 4,
          suggestedText: 'Ready for Nowruz',
          shown: false,
          expectedVersion: 3,
        },
      ],
    ]);
  });

  it('puts a refused switch back, says why and reads the list again', async () => {
    answers(no(409, 'marketing.changed'));
    show();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Nowruz' }));
    expect(await screen.findByText(/changed a moment ago/)).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Show Nowruz' }).ariaChecked).toBe('true');
    expect(reads()).toBe(1);
  });

  it('adds one, with days or without', async () => {
    show();
    press('Add occasion');
    send('Add occasion');
    expect(dialog().getAllByText('Fill this in.')).toHaveLength(2);
    expect(commands()).toEqual([]);
    fill('Name', ' Mother’s Day ');
    fill('Usually falls', 'Second Sunday of May');
    fill('First day in 2027', '2027-05-09');
    send('Add occasion');
    expect(dialog().getByText('Choose a day.')).toBeTruthy();
    fill('Last day in 2027', '2027-05-09');
    fill('Weeks to prepare', '3');
    fill(/^Categories/, 'Gifts, , Sweets');
    send('Add occasion');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      [
        'POST',
        'marketing/admin/occasions',
        {
          name: 'Mother’s Day',
          when: 'Second Sunday of May',
          categories: ['Gifts', 'Sweets'],
          leadWeeks: 3,
          suggestedText: '',
          shown: true,
          dates: { year: 2027, startsOn: '2027-05-09', endsOn: '2027-05-09' },
        },
      ],
    ]);
  });

  it('keeps what was typed when the name is taken', async () => {
    answers(no(400, 'validation.failed', { fields: [{ path: 'name', code: 'taken' }] }));
    show();
    press('Edit Nowruz');
    fill('Name', 'Ramadan');
    send('Save');
    expect(await dialog().findByText('Another occasion has this name.')).toBeTruthy();
    expect(dialog().getByLabelText('Name')).toHaveProperty('value', 'Ramadan');
  });

  it('removes only one that no campaign has, after a question', async () => {
    show();
    expect(
      screen.getByRole('button', { name: 'Ramadan is in campaigns, so it can only be hidden' }),
    ).toHaveProperty('disabled', true);
    answers({ ok: true, status: 204, body: null }, [RAMADAN]);
    press('Remove Nowruz…');
    expect(commands()).toEqual([]);
    send('Remove occasion');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      ['DELETE', 'marketing/admin/occasions/nowruz?expectedVersion=0', undefined],
    ]);
    // Its button is gone, so the focus goes to the next occasion.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Ramadan' }));
  });

  it('says so when a campaign took it in the meantime', async () => {
    answers(no(409, 'marketing.in-use'));
    show();
    press('Remove Nowruz…');
    send('Remove occasion');
    expect(await dialog().findByText(/A campaign has this occasion now/)).toBeTruthy();
  });
});

describe('the form of an occasion', () => {
  it('sends the days only when they are new, and never without both', () => {
    const form = occasionFormOf(RAMADAN);
    expect(occasionBody(form, RAMADAN, 2027)).not.toHaveProperty('dates');
    expect(occasionBody({ ...form, endsOn: '2027-03-10' }, RAMADAN, 2027)).toMatchObject({
      dates: { year: 2027, startsOn: '2027-02-08', endsOn: '2027-03-10' },
      expectedVersion: 3,
    });
    expect(occasionProblems({ ...form, startsOn: '', endsOn: '' }, RAMADAN)).toEqual({
      startsOn: 'day-required',
      endsOn: 'day-required',
    });
    expect(occasionProblems(occasionFormOf(NOWRUZ), NOWRUZ)).toEqual({});
  });

  it('checks the weeks and the categories', () => {
    const form = { ...occasionFormOf(NOWRUZ), leadWeeks: '27' };
    expect(occasionProblems({ ...form, categories: 'a,b,c,d,e,f,g,h,i,j,k,l,m' }, NOWRUZ)).toEqual({
      leadWeeks: 'weeks',
      categories: 'categories-many',
    });
  });

  it('has words for every refusal of the API', () => {
    const fields = [
      'name.taken',
      'dates.startsOn.other-year',
      'categories.2.length',
      'when.format',
    ];
    const failure = {
      status: 400,
      code: 'validation.failed',
      details: {
        fields: fields.map((one) => ({
          path: one.slice(0, one.lastIndexOf('.')),
          code: one.slice(one.lastIndexOf('.') + 1),
        })),
      },
    };
    const found = refusedFields(failure);
    expect(found).toEqual({
      name: 'taken',
      startsOn: 'other-year',
      categories: 'length',
      when: 'value',
    });
    for (const key of Object.values(found)) {
      expect(messages.campaigns.occasions.error).toHaveProperty(key);
    }
  });

  it('plans the next year in December', () => {
    expect([planningYear('2026-11-30'), planningYear('2026-12-01')]).toEqual([2026, 2027]);
  });
});
