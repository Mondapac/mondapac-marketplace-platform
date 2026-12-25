// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WeeklyHoursFields } from './weekly-hours-fields.tsx';
import {
  NO_WEEKLY_HOURS,
  weeklyHoursBody,
  weeklyHoursForm,
  weeklyHoursProblem,
  weeklyHoursProblemOf,
  weeklyHoursText,
  type WeeklyHours,
  type WeeklyHoursForm,
  type WeeklyHoursProblem,
} from './weekly-hours.ts';

afterEach(cleanup);

const form = (patch: Partial<WeeklyHoursForm>): WeeklyHoursForm => ({
  ...NO_WEEKLY_HOURS,
  limited: true,
  ...patch,
});
const saved = (patch: Partial<WeeklyHours> = {}): WeeklyHours => ({
  weekdays: [2, 5],
  from: '18:00',
  until: '21:00',
  timeZone: 'Australia/Brisbane',
  ...patch,
});

describe('the fields of the hours', () => {
  it('sends null when off, and what was saved back unchanged', () => {
    expect(weeklyHoursBody(NO_WEEKLY_HOURS)).toBeNull();
    expect(weeklyHoursBody(weeklyHoursForm(null))).toBeNull();
    expect(weeklyHoursBody(weeklyHoursForm(saved()))).toEqual({
      weekdays: [2, 5],
      from: '18:00',
      until: '21:00',
    });
    expect(weeklyHoursBody(form({ weekdays: [7, 1] }))).toEqual({
      weekdays: [1, 7],
      from: null,
      until: null,
    });
  });

  it.each<[string, Partial<WeeklyHoursForm>, WeeklyHoursProblem | null]>([
    ['nothing while it is off', { limited: false, weekdays: [] }, null],
    ['no day', { weekdays: [] }, 'weekdays'],
    ['every day, all day', {}, 'always'],
    ['midnight to midnight every day', { from: '00:00', until: '00:00' }, 'always'],
    ['midnight to midnight on one day', { weekdays: [2], from: '00:00', until: '00:00' }, null],
    ['an end without a start', { until: '21:00' }, 'from'],
    ['a start without an end', { from: '18:00' }, 'until'],
    ['one time twice', { from: '18:00', until: '18:00' }, 'same-time'],
    ['past midnight', { from: '22:00', until: '02:00' }, null],
  ])('finds %s', (_name, patch, problem) => {
    expect(weeklyHoursProblem(form(patch))).toBe(problem);
  });

  it('reads what the API answers', () => {
    expect(weeklyHoursProblemOf('promotion.hours.weekdays', 'required')).toBe('weekdays');
    expect(weeklyHoursProblemOf('hours.until', 'same-time')).toBe('same-time');
    expect(weeklyHoursProblemOf('hours', 'always')).toBe('always');
    expect(weeklyHoursProblemOf('hours', 'type')).toBe('value');
  });
});

describe('the hours in words', () => {
  it.each<[Partial<WeeklyHours>, string]>([
    [{}, 'Tue and Fri, 6:00 pm to 9:00 pm (Australia/Brisbane time)'],
    [{ from: null, until: null, weekdays: [2] }, 'Tue, all day (Australia/Brisbane time)'],
    [
      { weekdays: [1, 2, 3, 4, 5, 6, 7], from: '22:00', until: '02:00', timeZone: 'Asia/Tokyo' },
      'Every day, 10:00 pm to 2:00 am the next day (Asia/Tokyo time)',
    ],
    [{ until: '00:00' }, 'Tue and Fri, 6:00 pm to midnight (Australia/Brisbane time)'],
  ])('says %j', (patch, text) => {
    expect(weeklyHoursText(saved(patch), 'en-AU').replace(/\u202f|\u00a0/gu, ' ')).toBe(text);
  });
});

function Fields({
  problem = null,
  savedZone = null,
}: {
  problem?: WeeklyHoursProblem | null;
  savedZone?: string | null;
}) {
  const [value, setValue] = useState(NO_WEEKLY_HOURS);
  return (
    <>
      <WeeklyHoursFields
        value={value}
        zone="Australia/Brisbane"
        savedZone={savedZone}
        problem={problem}
        locale="en-AU"
        onChange={setValue}
      />
      <output>{JSON.stringify(weeklyHoursBody(value))}</output>
    </>
  );
}

describe('WeeklyHoursFields', () => {
  const turnOn = () => fireEvent.click(screen.getByRole('switch'));

  it('shows days and times only when it is on, and says whose clock they are on', () => {
    render(<Fields />);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    turnOn();
    expect(screen.getByText('Days and hours are on the clock of Australia/Brisbane.')).toBeTruthy();
    for (const day of ['Monday', 'Wednesday', 'Thursday', 'Saturday', 'Sunday']) {
      fireEvent.click(screen.getByRole('checkbox', { name: day }));
    }
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '21:00' } });
    expect(screen.getByRole('status').textContent).toBe(
      '{"weekdays":[2,5],"from":"18:00","until":"21:00"}',
    );
  });

  it('says that a save moves hours that were saved on another clock', () => {
    render(<Fields savedZone="Australia/Perth" />);
    turnOn();
    expect(screen.getByText(/saved on the clock of Australia\/Perth\. If you save/)).toBeTruthy();
  });

  it('sets nothing while the zone is not known, and says so', () => {
    render(
      <WeeklyHoursFields
        value={NO_WEEKLY_HOURS}
        zone={null}
        problem={null}
        locale="en-AU"
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true);
    expect(screen.getByText(/your time zone could not be loaded/)).toBeTruthy();
  });

  it('marks the first day, or the time, that a problem is about', () => {
    render(<Fields problem="weekdays" />);
    turnOn();
    expect(screen.getByRole('checkbox', { name: 'Monday' }).getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(screen.getByText('Choose at least one day.')).toBeTruthy();
    cleanup();
    render(<Fields problem="same-time" />);
    turnOn();
    expect(screen.getByLabelText('To').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('From').getAttribute('aria-invalid')).toBeNull();
  });
});
