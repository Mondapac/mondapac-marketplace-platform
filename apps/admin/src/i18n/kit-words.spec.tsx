// @vitest-environment jsdom
import { ENGLISH_KIT_WORDS, FOOD_FACTS_COPY, useKitWords, WRITER_COPY } from '@mondapac/ui';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { useFoodFactsCopy, useWriterCopy } from '../catalog/product-form/form-copy.ts';
import { PanelKitWords } from './kit-words.tsx';

const wrapper = ({ children }: { readonly children: ReactNode }) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PanelKitWords>{children}</PanelKitWords>
  </NextIntlClientProvider>
);

it('gives the kit the same English words as it says without a panel', () => {
  const { result } = renderHook(useKitWords, { wrapper });
  const { select, ...words } = result.current;
  const { select: english, ...englishWords } = ENGLISH_KIT_WORDS;
  expect(words).toEqual(englishWords);
  expect(select).toEqual({
    ...english,
    remove: expect.any(Function) as unknown,
    limitReached: expect.any(Function) as unknown,
  });
  expect(select.remove('Fig')).toBe(english.remove('Fig'));
  expect(select.limitReached(3)).toBe(english.limitReached(3));
});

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

it.each([
  ['the Food facts card', useFoodFactsCopy, FOOD_FACTS_COPY],
  ['the AI writer', useWriterCopy, WRITER_COPY],
])('%s of the product form says in English what the kit says by itself', (_name, hook, english) => {
  const { result } = renderHook<object, unknown>(hook, { wrapper });
  expect(said(result.current)).toEqual(said(english));
});
