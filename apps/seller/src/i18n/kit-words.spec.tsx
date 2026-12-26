// @vitest-environment jsdom
import {
  ENGLISH_KIT_WORDS,
  ENGLISH_WEEKLY_HOURS_WORDS,
  FOOD_FACTS_COPY,
  useKitWords,
  WEEKLY_HOURS_COPY,
  WRITER_COPY,
} from '@mondapac/ui';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { useFoodFactsCopy, useWriterCopy } from '../catalog/form-copy.ts';
import { PanelKitWords, useWeeklyHoursCopy, useWeeklyHoursWords } from './kit-words.tsx';

const wrapper = ({ children }: { readonly children: ReactNode }) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PanelKitWords>{children}</PanelKitWords>
  </NextIntlClientProvider>
);

const COUNTS = [0, 1, 2].flatMap((certification) =>
  [0, 1, 3].map((other) => ({ certification, other })),
);

/** Every text of a copy object, with its functions called, so two of them can be compared. */
function said(copy: object): unknown {
  return Object.fromEntries(
    Object.entries(copy).map(([key, value]) => {
      if (typeof value === 'object') return [key, said(value as object)];
      if (typeof value !== 'function') return [key, value];
      const call = value as (...args: unknown[]) => string;
      return [
        key,
        key === 'leftOut'
          ? COUNTS.filter((count) => count.certification + count.other > 0).map((c) => call(c))
          : [call('one', 'two', 'three'), call(3, 14, 15)],
      ];
    }),
  );
}

describe('the kit words of the English panel', () => {
  it.each([
    ['the few words', useKitWords, ENGLISH_KIT_WORDS],
    ['the Food facts card', useFoodFactsCopy, FOOD_FACTS_COPY],
    ['the AI writer', useWriterCopy, WRITER_COPY],
    ['the weekly hours fields', useWeeklyHoursCopy, WEEKLY_HOURS_COPY],
    ['the weekly hours sentence', useWeeklyHoursWords, ENGLISH_WEEKLY_HOURS_WORDS],
  ])('%s: the same as the kit says without a panel', (_name, hook, english) => {
    const { result } = renderHook<object, unknown>(hook, { wrapper });
    expect(said(result.current)).toEqual(said(english));
  });
});
