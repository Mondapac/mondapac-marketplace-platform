// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/points-program',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { PointsView } from './points-view.tsx';
import type { Limit } from '../limits/types.ts';
import {
  POINTS_LIMITS_PATH,
  type PointsProgram,
  type PointsTab,
  type ProgramPreview,
  type ProgramVersion,
} from './types.ts';

const call = vi.mocked(callApi);
const GOLD = '0190a000-0000-7000-8000-000000000001';
const VERSION: ProgramVersion = {
  version: 3,
  currency: 'AUD',
  worse: false,
  startsAt: '2026-12-01T00:00:00Z',
  publishedAt: '2026-12-01T00:00:00Z',
  cancelledAt: null,
  rates: [{ fromMinor: '0', on: true, base: 100, plans: { [GOLD]: 200 } }],
  rewards: [
    {
      id: '0190a000-0000-7000-8000-000000000002',
      kind: 'STORE_CREDIT',
      on: true,
      points: 600,
      perMonth: null,
      perYear: null,
      amountMinor: '500',
    },
  ],
  expiryMonths: 12,
  activities: null,
};
const PROGRAM: PointsProgram = {
  current: VERSION,
  scheduled: null,
  lastVersion: 3,
  name: { version: 1, name: 'Mondapoint' },
  plans: [{ id: GOLD, name: 'Gold', programName: 'Club', published: true }],
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  limits: {
    maxRewardMinor: '2000',
    maxReturnBps: 1000,
    minDeliveryPoints: 300,
    minPlanMonthPoints: 300,
    lossNoticeOn: true,
  },
  earliestWorseStart: '2027-02-26',
  noticeDays: 60,
  enabled: true,
  taxConfirmed: true,
  activitiesGiven: 0,
};
const BETTER: ProgramPreview = {
  fields: [],
  losses: [],
  activityLosses: [],
  unchanged: false,
  earliestStart: null,
  cost: {
    rows: [{ fromMinor: '0', baseMinor: '84', plans: { [GOLD]: '167' } }],
    lowBps: 84,
    highBps: 167,
    activitiesMinor: null,
  },
  month: null,
};
const WORSE: ProgramPreview = {
  ...BETTER,
  losses: [{ kind: 'RATE', planId: GOLD, fromMinor: '0', before: 200, after: 150 }],
  earliestStart: '2027-02-26',
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
const reply = {
  preview: BETTER,
  program: PROGRAM,
  command: (() => ok(VERSION)) as (path: string) => Answer,
  limits: [] as readonly Limit[],
};
const commands = () =>
  call.mock.calls
    .filter(([method, path]) => method !== 'GET' && !path.endsWith('/preview'))
    .map(([method, path, body]) => [method, path, body]);

const page = (program: Partial<PointsProgram> = {}, publisher = true, tab: PointsTab = 'earning') =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <PointsView
        initialTab={tab}
        initial={{ ...PROGRAM, ...program }}
        publisher={publisher}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
/** On once the changes are checked. */
const publish = async () => {
  const send = dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' });
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockReset();
  Object.assign(reply, {
    preview: BETTER,
    program: PROGRAM,
    command: () => ok(VERSION),
    limits: [],
  });
  call.mockImplementation((method, path) =>
    Promise.resolve(
      path.endsWith('/preview')
        ? ok(reply.preview)
        : method !== 'GET'
          ? reply.command(path)
          : path === POINTS_LIMITS_PATH
            ? ok({ currency: 'AUD', limits: reply.limits })
            : path.includes('/versions')
              ? ok({ items: [{ ...VERSION, publishedByName: null }], next: null })
              : ok(reply.program),
    ),
  );
});
afterEach(cleanup);

describe('the limits of the points program', () => {
  const limit = (setting: string, unit: Limit['unit'], amount: string): Limit => ({
    setting,
    unit,
    amount,
    min: '1',
    max: '100000',
    waits: 'raise',
    secondAdmin: setting.startsWith('correction'),
    since: null,
    followsId: null,
    pending: null,
  });
  const LIMITS = [
    limit('max-reward', 'money', '2000'),
    limit('max-return', 'bps', '1000'),
    limit('min-delivery-points', 'points', '300'),
    limit('min-plan-month-points', 'points', '300'),
    limit('correction-buyer-month', 'points', '2000'),
    limit('correction-staff-month', 'points', '20000'),
    limit('correction-max', 'points', '50000'),
  ];
  const section = () => screen.findByRole('region', { name: 'Limits of the points program' });

  it('shows every limit with its own words, in two groups, and lets a publisher change one', async () => {
    reply.limits = LIMITS;
    page();
    const limits = within(await section());
    expect(await limits.findByText('$20.00')).toBeTruthy();
    expect(limits.getByText('10%')).toBeTruthy();
    const words = messages['points-program'].limits;
    for (const { name } of Object.values(words.setting))
      expect(limits.getByText(name)).toBeTruthy();
    for (const group of Object.values(words.group)) expect(limits.getByText(group)).toBeTruthy();
    fireEvent.click(limits.getByRole('button', { name: 'Change: Most points in one correction' }));
    expect(dialog().getByLabelText(/^New/)).toBeTruthy();
  });

  it('gives an admin who may only see the program no button', async () => {
    reply.limits = LIMITS;
    page({}, false);
    const limits = within(await section());
    expect(await limits.findByText('$20.00')).toBeTruthy();
    expect(limits.queryAllByRole('button', { name: /^Change/ })).toEqual([]);
  });
});

describe('the points program', () => {
  it('starts a new range with the rates of the last one, and puts ranges in order', async () => {
    page();
    press('Add an amount range');
    expect(screen.getByLabelText<HTMLInputElement>('Gold, New range').value).toBe('2');
    expect(document.activeElement).toBe(screen.getByLabelText('Orders from (AUD)'));
    type('Orders from (AUD)', '150');
    press('Add an amount range');
    const amounts = () => screen.getAllByLabelText<HTMLInputElement>('Orders from (AUD)');
    fireEvent.change(amounts()[1]!, { target: { value: '80' } });
    fireEvent.blur(amounts()[1]!);
    await waitFor(() => expect(amounts().map(({ value }) => value)).toEqual(['80', '150']));
  });

  it('keeps the rows in place until a click has ended', async () => {
    page();
    press('Add an amount range');
    type('Orders from (AUD)', '150');
    press('Add an amount range');
    const amounts = () => screen.getAllByLabelText<HTMLInputElement>('Orders from (AUD)');
    fireEvent.change(amounts()[1]!, { target: { value: '80' } });
    fireEvent.mouseDown(document.body);
    fireEvent.blur(amounts()[1]!);
    expect(amounts().map(({ value }) => value)).toEqual(['150', '80']);
    fireEvent.mouseUp(document.body);
    await waitFor(() => expect(amounts().map(({ value }) => value)).toEqual(['80', '150']));
  });

  it('puts the ranges in order for a review that is asked from the last field', async () => {
    page();
    press('Add an amount range');
    type('Orders from (AUD)', '150');
    press('Add an amount range');
    const amounts = () => screen.getAllByLabelText<HTMLInputElement>('Orders from (AUD)');
    fireEvent.change(amounts()[1]!, { target: { value: '80' } });
    press('Review and publish');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(amounts().map(({ value }) => value)).toEqual(['80', '150']);
  });

  it('gives a new range none of the marks of a removed one', async () => {
    page();
    press('Add an amount range');
    press('Review and publish');
    press('Remove New range');
    fireEvent.click(dialog().getByRole('button', { name: 'Remove range' }));
    await waitFor(() => expect(screen.queryByLabelText('Orders from (AUD)')).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add an amount range' }),
    );
    press('Add an amount range');
    expect(screen.queryByText('Enter an amount like 25.00.')).toBeNull();
  });

  it('marks no new range for the mistakes of another', () => {
    page();
    press('Add an amount range');
    press('Review and publish');
    expect(screen.getAllByText('Enter an amount like 25.00.')).toHaveLength(1);
    press('Add an amount range');
    expect(screen.getAllByText('Enter an amount like 25.00.')).toHaveLength(1);
  });

  it('has nothing to save after a cell was filled and cleared again', () => {
    page({ current: { ...VERSION, rates: [{ ...VERSION.rates[0]!, plans: {} }] } });
    type('Gold, Any amount', '3');
    expect(screen.getByRole('button', { name: 'Review and publish' })).toBeTruthy();
    type('Gold, Any amount', '');
    expect(screen.queryByRole('button', { name: 'Review and publish' })).toBeNull();
  });

  it('has nothing to save after a rate was cleared and typed again', () => {
    const silver = { id: GOLD.replace(/1$/, '3'), name: 'Silver', programName: 'Club' };
    page({
      plans: [...PROGRAM.plans, { ...silver, published: true }],
      current: {
        ...VERSION,
        rates: [{ ...VERSION.rates[0]!, plans: { [GOLD]: 200, [silver.id]: 150 } }],
      },
    });
    type('Gold, Any amount', '');
    expect(screen.getByRole('button', { name: 'Review and publish' })).toBeTruthy();
    type('Gold, Any amount', '2');
    expect(screen.queryByRole('button', { name: 'Review and publish' })).toBeNull();
  });

  it('names the tab that has the mistake, and goes to the reward', async () => {
    const fields = [{ path: 'rewards.0.points', code: 'too-few' }];
    reply.preview = { ...BETTER, cost: null, fields };
    page();
    type('Gold, Any amount', '2.5');
    expect(
      await screen.findByText('Shows the cost once the mistakes in Rewards are fixed.'),
    ).toBeTruthy();
    press('Review and publish');
    const edit = await screen.findByRole('button', { name: 'Edit $5.00 store credit' });
    await waitFor(() => expect(document.activeElement).toBe(edit));
  });

  it('publishes a better rate now, against the version that was read', async () => {
    page();
    type('Gold, Any amount', '2.5');
    press('Review and publish');
    await publish();
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toEqual([
      'POST',
      'loyalty/admin/program/publish',
      {
        rates: [{ fromMinor: '0', on: true, base: 100, plans: { [GOLD]: 250 } }],
        rewards: VERSION.rewards,
        expiryMonths: 12,
        activities: null,
        startsOn: null,
        expectedVersion: 3,
      },
    ]);
  });

  it('says what buyers lose and starts it on the first day that leaves the notice time', async () => {
    reply.preview = WORSE;
    page();
    type('Gold, Any amount', '1.5');
    press('Review and publish');
    expect(await dialog().findByText('Gold, Any amount: 1.5 points instead of 2')).toBeTruthy();
    expect(dialog().queryByRole('radio')).toBeNull();
    expect(dialog().getByLabelText<HTMLInputElement>('Start day').value).toBe('2027-02-26');
    await publish();
    await waitFor(() =>
      expect(commands()[0]?.[2]).toMatchObject({ startsOn: '2027-02-26', expectedVersion: 3 }),
    );
  });

  it('switches a way to earn on once its budget is there, and says what was given', async () => {
    page({ activitiesGiven: 1250 });
    expect(screen.getByText(/^1,250 given this month/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'New store is on' }));
    press('Review and publish');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Enter a number from 1 to 1,000,000,000.')).toBeTruthy();
    const budget = 'Points budget for all buyers a month';
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(budget)));
    type(budget, '500000');
    type('Points: New store', '40');
    press('Review and publish');
    expect(await dialog().findByText('New store: 40 points · 3 times a month')).toBeTruthy();
    await publish();
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]?.[2]).toMatchObject({
      startsOn: null,
      activities: {
        ways: [
          { kind: 'FIRST_ORDER', on: false, points: 100, perMonth: null, shops: null },
          { kind: 'ACCOUNT_COMPLETE', on: false },
          { kind: 'SHOPS_IN_MONTH', on: false, shops: 3 },
          { kind: 'NEW_SHOP', on: true, points: 40, perMonth: 3, shops: null },
          { kind: 'NEW_CATEGORY', on: false },
        ],
        monthCap: 200,
        monthBudget: 500_000,
      },
    });
  });

  it('starts a smaller mission on the first of a month, also while no mail can go out', async () => {
    reply.preview = {
      ...BETTER,
      activityLosses: [
        { kind: 'NEW_SHOP', change: 'HARDER' },
        { kind: null, change: 'LESS' },
      ],
      earliestStart: '2027-01-01',
    };
    const way = { kind: 'NEW_SHOP', on: true, points: 30, perMonth: 3, shops: null } as const;
    const activities = { ways: [way], monthCap: 200, monthBudget: 5000 };
    page({
      current: { ...VERSION, activities },
      limits: { ...PROGRAM.limits, lossNoticeOn: false },
    });
    type('Times a month: New store', '1');
    type('Most points for one buyer a month', '150');
    press('Review and publish');
    expect(await dialog().findByText('New store: once a month instead of 3')).toBeTruthy();
    expect(
      dialog().getByText('One buyer gets at most 150 points a month instead of 200'),
    ).toBeTruthy();
    expect(dialog().getByText(/^A month that has begun does not change/)).toBeTruthy();
    expect(dialog().queryByText(/^Buyers with points get an email/)).toBeNull();
    expect(dialog().getByLabelText<HTMLInputElement>('Start day').value).toBe('2027-01-01');
    fireEvent.change(dialog().getByLabelText('Start day'), { target: { value: '2027-02-15' } });
    await publish();
    expect(await dialog().findByText('Choose the first day of a month.')).toBeTruthy();
    expect(commands()).toEqual([]);
  });

  it('publishes no loss while buyers cannot be told', async () => {
    reply.preview = WORSE;
    page({ limits: { ...PROGRAM.limits, lossNoticeOn: false } });
    type('Gold, Any amount', '1.5');
    press('Review and publish');
    expect(await dialog().findByText(/^You cannot publish this yet/)).toBeTruthy();
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(
      true,
    );
  });

  it('keeps the dialog open for a day that the API refuses', async () => {
    reply.preview = WORSE;
    reply.command = () =>
      no(400, 'validation.failed', { fields: [{ path: 'startsOn', code: 'notice' }] });
    page();
    type('Gold, Any amount', '1.5');
    press('Review and publish');
    await publish();
    expect(await dialog().findByText(/^Buyers must be told 60 days before/)).toBeTruthy();
  });

  it('goes to a wrong field in place of the dialog', async () => {
    page();
    type('Gold, Any amount', '11');
    press('Review and publish');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Enter 0 to 10, like 1.5.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Gold, Any amount')),
    );
  });

  it('asks for a name before the first version', () => {
    page({ current: null, lastVersion: 0, name: null });
    press('Review and publish');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Give the points a name first.')).toBeTruthy();
  });

  it('adds a range, and removes it only after the question', async () => {
    page();
    press('Add an amount range');
    type('Orders from (AUD)', '150');
    expect(screen.getByLabelText('No plan, From 150 AUD')).toBeTruthy();
    press('Remove From 150 AUD');
    fireEvent.click(dialog().getByRole('button', { name: 'Remove range' }));
    await waitFor(() => expect(screen.queryByLabelText('Orders from (AUD)')).toBeNull());
  });

  it('adds a reward to the draft and takes the tab along in the address', () => {
    page();
    fireEvent.click(screen.getByRole('tab', { name: 'Rewards' }));
    expect(window.location.search).toBe('?tab=rewards');
    press('Add a reward');
    fireEvent.change(dialog().getByLabelText('What the buyer gets'), {
      target: { value: 'FREE_DELIVERY' },
    });
    fireEvent.change(dialog().getByLabelText('Price in points'), { target: { value: '100' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add reward' }));
    expect(dialog().getByText('This costs too few points. Ask at least 300.')).toBeTruthy();
    fireEvent.change(dialog().getByLabelText('Price in points'), { target: { value: '1200' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add reward' }));
    expect(screen.getByRole('rowheader', { name: 'Free delivery from one store' })).toBeTruthy();
    expect(screen.getByText('1,200')).toBeTruthy();
    expect(commands()).toEqual([]);
  });

  it('shows the change that waits, and cancels it after the question', async () => {
    const scheduled = {
      ...VERSION,
      version: 4,
      worse: true,
      startsAt: '2027-02-25T14:00:00Z',
      losses: WORSE.losses,
    };
    page({ scheduled, lastVersion: 4 });
    expect(screen.getByRole('heading', { name: 'A change starts on 26 Feb 2027' })).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    press('Cancel this change');
    expect(commands()).toEqual([]);
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel this change' }));
    await waitFor(() =>
      expect(commands()).toEqual([['POST', 'loyalty/admin/program/cancel', { version: 4 }]]),
    );
    expect(await screen.findByRole('tab', { name: 'Earning' })).toBeTruthy();
  });

  it('offers to load again when another admin published meanwhile', async () => {
    reply.command = () => no(409, 'loyalty.program-changed');
    reply.program = { ...PROGRAM, lastVersion: 9, current: { ...VERSION, version: 9 } };
    page();
    type('Gold, Any amount', '2.5');
    press('Review and publish');
    await publish();
    fireEvent.click(await dialog().findByRole('button', { name: 'Load again' }));
    expect(await screen.findByText(/^Version 9, since/)).toBeTruthy();
  });

  it('names the points without a new version', async () => {
    reply.command = () => ok({ version: 2, name: 'Star points' });
    page();
    press('Change the name');
    fireEvent.change(dialog().getByLabelText('Name'), { target: { value: 'Star points' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Star points')).toBeTruthy();
    expect(commands()).toEqual([
      ['PUT', 'loyalty/admin/program/name', { name: 'Star points', expectedVersion: 1 }],
    ]);
  });

  it('lets a viewer read the program and its history, and change nothing', async () => {
    page({}, false);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change the name' })).toBeNull();
    expect(screen.getByText('No plan 1 · Gold 2')).toBeTruthy();
    press('History');
    expect(await screen.findByText(/by an admin who left$/)).toBeTruthy();
    expect(call.mock.calls.some(([, path]) => path.endsWith('/preview'))).toBe(false);
  });
});
