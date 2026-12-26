// @vitest-environment jsdom
import { ENGLISH_WEEKLY_HOURS_WORDS, WEEKLY_HOURS_COPY } from '@mondapac/ui';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { useWeeklyHoursCopy, useWeeklyHoursWords } from './hours-words.ts';

const wrapper = ({ children }: { readonly children: ReactNode }) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {children}
  </NextIntlClientProvider>
);

it('says the weekly hours of a promotion as the kit does without a panel', () => {
  const words = renderHook(useWeeklyHoursWords, { wrapper }).result.current;
  const english = ENGLISH_WEEKLY_HOURS_WORDS;
  expect([words.everyDay, words.allDay]).toEqual([english.everyDay, english.allDay]);
  expect(words.toMidnight('18:00')).toBe(english.toMidnight('18:00'));
  expect(words.between('09:00', '17:00')).toBe(english.between('09:00', '17:00'));
  expect(words.nextDay('22:00', '02:00')).toBe(english.nextDay('22:00', '02:00'));
  expect(words.whole('Mon', 'all day', 'Brisbane')).toBe(
    english.whole('Mon', 'all day', 'Brisbane'),
  );

  const { zone, moved, ...copy } = renderHook(useWeeklyHoursCopy, { wrapper }).result.current;
  const { zone: kitZone, moved: kitMoved, ...kitCopy } = WEEKLY_HOURS_COPY;
  expect(copy).toEqual(kitCopy);
  expect(zone('Brisbane')).toBe(kitZone('Brisbane'));
  expect(moved('Perth', 'Brisbane')).toBe(kitMoved('Perth', 'Brisbane'));
});
