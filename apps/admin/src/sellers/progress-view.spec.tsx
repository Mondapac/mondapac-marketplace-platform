// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
// Shown or not is checked here; the card itself in reminder-card.spec.tsx.
vi.mock('./reminder-card.tsx', () => ({
  ReminderCard: ({ lastSent }: { lastSent: string }) => <p>reminder card {lastSent}</p>,
}));

import { ProgressView } from './progress-view.tsx';
import type { SellerProgress } from './progress-types.ts';

const step = (key: string, state: string, fieldsLeft: number | null = null) => ({
  titleKey: `sellers.steps.${key}`,
  state,
  fieldsLeft,
});

const progress = (over: Partial<SellerProgress> = {}): SellerProgress => ({
  sellerId: '0190a000-0000-7000-8000-0000000000a1',
  status: 'details-incomplete',
  storeName: 'Nundah Corner Store',
  slug: null,
  origin: 'self',
  owner: { displayName: 'Ibrahim Osman', email: 'ibrahim@nundah.example' },
  serviceAreaCode: null,
  serviceAreaName: null,
  outsideServiceArea: null,
  timezone: null,
  missing: ['address', 'timezone', 'identifier', 'slug'],
  steps: [
    step('business', 'done'),
    step('address', 'to-do', 2),
    step('number', 'to-do', 1),
    step('slug', 'to-do', 1),
    step('submit', 'waiting'),
  ],
  submitted: false,
  createdAt: '2026-11-29T04:31:00.000Z',
  lastChangedAt: '2026-11-29T04:31:00.000Z',
  ...over,
});

const show = async (value: SellerProgress) => render(await ProgressView({ progress: value }));

describe('the seller page of a seller that has submitted nothing', () => {
  afterEach(cleanup);

  it('names the store with its status, says why nothing is under review, and lists the steps', async () => {
    await show(progress());

    expect(screen.getByRole('heading', { level: 1, name: 'Nundah Corner Store' })).toBeTruthy();
    expect(screen.getByText('Details incomplete')).toBeTruthy();
    expect(screen.getByText('Nothing submitted yet')).toBeTruthy();
    expect(screen.getByText(/still filling in their details/)).toBeTruthy();
    expect(screen.getByText('1 of 4 parts done')).toBeTruthy();
    const steps = within(screen.getByRole('list'));
    const items = steps.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual([
      'Business detailsDone',
      'Address and time zone2 fields leftTo do',
      'Business number1 field leftTo do',
      'Shop address1 field leftTo do',
      'Submit for reviewWaiting',
    ]);
    expect(screen.getByRole('link', { name: 'Back to sellers' }).getAttribute('href')).toBe(
      '/sellers',
    );
  });

  it('shows the owner with the masked address and no mail link, and "No owner yet" when there is none', async () => {
    await show(progress({ owner: { displayName: 'Ibrahim Osman', email: 'i***@n***.example' } }));
    expect(screen.getByText('Ibrahim Osman')).toBeTruthy();
    expect(screen.getByText('i***@n***.example')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /@/ })).toBeNull();
    cleanup();

    await show(progress({ owner: null, origin: 'invitation' }));
    expect(screen.getByText('No owner yet')).toBeTruthy();
    expect(screen.getByText('Invited by Mondapac')).toBeTruthy();
  });

  it('tells a ready seller apart, with its area, zone and shop address', async () => {
    await show(
      progress({
        status: 'ready-to-submit',
        storeName: 'R9 Test Grocer',
        slug: 'r9-test-grocer',
        serviceAreaCode: 'greater-brisbane',
        serviceAreaName: 'Greater Brisbane',
        timezone: 'Australia/Brisbane',
        missing: [],
        steps: [
          step('business', 'done'),
          step('address', 'done'),
          step('number', 'done'),
          step('slug', 'done'),
          step('submit', 'to-do'),
        ],
      }),
    );
    expect(screen.getByText('Ready to submit')).toBeTruthy();
    expect(screen.getByText(/only needs to press Submit for review/)).toBeTruthy();
    expect(screen.getByText('4 of 4 parts done')).toBeTruthy();
    expect(screen.getByText('r9-test-grocer')).toBeTruthy();
    expect(screen.getByText('Greater Brisbane')).toBeTruthy();
    expect(screen.getByText('Australia/Brisbane')).toBeTruthy();
  });

  it('warns about an address outside the areas, and names an unnamed store plainly', async () => {
    await show(
      progress({
        status: 'outside-service-area',
        storeName: null,
        steps: [step('address', 'needs-attention')],
      }),
    );
    expect(screen.getByRole('heading', { level: 1, name: 'No store name yet' })).toBeTruthy();
    expect(screen.getByText(/outside the areas that take new sellers/)).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
  });

  it('offers a reminder only where the owner can still finish the application', async () => {
    const reminders = { sentCount: 1, lastSentAt: '2026-11-30T04:31:00.000Z', stopped: false };
    await show(progress({ reminders }));
    expect(screen.getByText(/^reminder card .*30 Nov/)).toBeTruthy();
    for (const over of [
      {},
      { reminders, owner: null },
      { reminders, status: 'outside-service-area' },
      { reminders, status: 'rejected' },
    ]) {
      cleanup();
      await show(progress(over));
      expect(screen.queryByText(/reminder card/)).toBeNull();
    }
    cleanup();
    await show(progress({ reminders: null, status: 'ready-to-submit' }));
    expect(screen.getByText(/reminder card/)).toBeTruthy();
  });
});
