// @vitest-environment jsdom
import { COUNTRY_OPTIONS } from '@mondapac/ui';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { useCountryOptions } from './countries.ts';

const persian = {
  ...messages,
  countries: { ...messages.countries, AU: 'استرالیا', AF: 'افغانستان', DE: 'آلمان' },
};
const provide =
  (locale: string, own: typeof messages) =>
  ({ children }: { readonly children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={own}>
      {children}
    </NextIntlClientProvider>
  );
const optionsIn = (locale: string, own = messages) =>
  renderHook(useCountryOptions, { wrapper: provide(locale, own) }).result.current;

it('has every country as a text, with the English of the shared list', () => {
  expect(messages.countries).toEqual(
    Object.fromEntries(COUNTRY_OPTIONS.map(({ value, label }) => [value, label])),
  );
  expect(optionsIn('en-AU')).toBe(COUNTRY_OPTIONS);
});

it('gives them in the page’s language, in the order of their names there', () => {
  const options = optionsIn('fa-AU', persian);
  expect(options).toHaveLength(COUNTRY_OPTIONS.length);
  const own = options.filter(({ value }) => ['AU', 'AF', 'DE'].includes(value));
  expect(own.map(({ label }) => label)).toEqual(['آلمان', 'استرالیا', 'افغانستان']);
  // The search still finds the English name.
  expect(own.map(({ keywords }) => keywords)).toEqual(['Germany', 'Australia', 'Afghanistan']);
});

it('keeps the shared order in the page the server renders', () => {
  const First = () => <>{useCountryOptions()[0]!.label}</>;
  const Page = provide('fa-AU', persian);
  expect(
    renderToString(
      <Page>
        <First />
      </Page>,
    ),
  ).toBe('افغانستان');
});
