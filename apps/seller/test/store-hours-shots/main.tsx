import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StoreHours } from '../../src/store-hours/store-hours.tsx';
import type { SpecialDay, StoreHoursView } from '../../src/store-hours/types.ts';
import { addDays } from '../../src/store-hours/hours.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'own';
const ZONE = 'Australia/Brisbane';
const at = (startDay: number, startMinute: number, lengthMinutes: number) => ({
  startDay,
  startMinute,
  lengthMinutes,
});
const usual = [1, 2, 3, 4, 5].map((day) => at(day, 540, 480));
const ramadan: readonly SpecialDay[] = Array.from({ length: 30 }, (_, i) => ({
  date: addDays('2027-02-08', i),
  periods: [{ startMinute: 900, lengthMinutes: 600 }],
  label: 'Ramadan hours',
}));
const view: StoreHoursView = {
  enabled: true,
  version: 4,
  zone: ZONE,
  week:
    scenario === 'usual'
      ? null
      : [
          ...[1, 2, 3, 4].map((day) => at(day, 600, 540)),
          at(5, 600, 120),
          at(5, 840, 420),
          at(6, 960, 540),
          ...(scenario === 'errors' ? [at(7, 30, 720)] : []),
        ],
  marketWeek: usual,
  specialDays:
    scenario === 'usual'
      ? []
      : [
          { date: '2027-01-01', periods: [], label: "New Year's Day" },
          ...ramadan,
          { date: '2027-03-20', periods: [], label: 'Nowruz' },
        ],
  limits: { periodsPerDayMax: 4, specialDaysMax: 60, daysAheadMax: 400, closedDaysMax: 30 },
  calendar: {
    holidays: [
      ['2026-12-28', 'Boxing Day', 'Additional public holiday'],
      ['2027-01-01', "New Year's Day", null],
      ['2027-01-26', 'Australia Day', null],
      ['2027-03-26', 'Good Friday', null],
      ['2027-03-29', 'Easter Monday', null],
      ['2027-08-11', 'Royal Queensland Show', 'Brisbane area only'],
    ].map(([date, name, note]) => ({ date: date!, name: name!, note: note ?? null })),
    occasions: ['Ramadan', 'Eid al-Fitr', 'Eid al-Adha', 'Nowruz', 'Lunar New Year', 'Diwali'],
  },
};
globalThis.fetch = () => Promise.resolve(new Response('{}'));

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
    <main className="mx-auto max-w-7xl p-4">
      <StoreHours initial={view} today="2026-12-28" csrfToken="tok" canEdit={scenario !== 'view'} />
    </main>
  </NextIntlClientProvider>,
);
