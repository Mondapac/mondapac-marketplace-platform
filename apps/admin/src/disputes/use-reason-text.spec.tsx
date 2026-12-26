// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { reasonText } from './evidence.ts';
import { useReasonText } from './use-reason-text.ts';

const inPage = (texts: Record<string, string>) =>
  renderHook(() => useReasonText(), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <NextIntlClientProvider locale="en-AU" messages={{ disputes: { 'stripe-reason': texts } }}>
        {children}
      </NextIntlClientProvider>
    ),
  }).result.current;

it('has every reason of Stripe as the panel wrote it before, and spells out a new one', () => {
  const texts: Record<string, string> = messages.disputes['stripe-reason'];
  const text = inPage(texts);
  for (const key of Object.keys(texts)) {
    const code = key.replaceAll('-', '_');
    expect(text(code)).toBe(reasonText(code));
  }
  expect(Object.keys(texts)).toHaveLength(16);
  expect(text('a_new_reason')).toBe('A new reason');
  expect(inPage({ duplicate: 'Doppelt' })('duplicate')).toBe('Doppelt');
});
