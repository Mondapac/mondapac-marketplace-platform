// @vitest-environment jsdom
import { ENGLISH_KIT_WORDS, useKitWords } from '@mondapac/ui';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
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
