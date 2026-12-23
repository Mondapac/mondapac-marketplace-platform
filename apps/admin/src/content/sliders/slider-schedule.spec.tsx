// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { SCHEDULE } from '../../../test/sliders-data.ts';

const router = { push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { SliderSchedule, type SliderScheduleView } from './slider-schedule.tsx';

function mount(schedule: SliderScheduleView | null) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SliderSchedule schedule={schedule} zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );
}
afterEach(cleanup);

describe('the Schedule of the sliders (PR 3.1)', () => {
  it('draws each published slider with its slides, gaps and the Market clock', () => {
    mount(SCHEDULE as SliderScheduleView);
    expect(screen.getByText(/Market’s clock \(Australia\/Brisbane\)/u)).toBeTruthy();
    const home = within(screen.getByRole('region', { name: 'Home top' }));
    expect(home.getAllByText('Only the fallback slide', { exact: false })).toHaveLength(2);
    // A weekly slide is one line on a phone, not 60 starts and ends.
    expect(home.getByText(/Iftar boxes, every evening: Mon, Tue.*6:00|18:00/u)).toBeTruthy();
    expect(home.getByText(/Boxing Day fruit boxes: Starts/u)).toBeTruthy();
    const summer = within(screen.getByRole('region', { name: 'Summer campaign' }));
    expect(summer.getByText(/Nothing planned/u)).toBeTruthy();
    expect(summer.queryByText(/Cold drinks: Starts/u)).toBeNull();
    const ramadan = within(screen.getByRole('region', { name: 'Ramadan 2026' }));
    expect(ramadan.getByText('Paused')).toBeTruthy();
    expect(ramadan.getByText('Not on a page')).toBeTruthy();
  });

  it('says so when the schedule cannot be read, and when nothing is published', () => {
    mount(null);
    expect(screen.getByRole('alert').textContent).toMatch(/could not be loaded/u);
    cleanup();
    mount({ ...(SCHEDULE as SliderScheduleView), sliders: [] });
    expect(screen.getByText('No published sliders yet.')).toBeTruthy();
  });
});
