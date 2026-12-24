// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { BrandPage } from './brand-page.tsx';

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const page = (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <BrandPage
      brand={null}
      canEdit
      csrfToken="csrf-1"
      zone="Australia/Brisbane"
      storefrontOrigin="https://shop.example"
      languages={null}
    />
  </NextIntlClientProvider>
);

const originOptions = (within: ParentNode) =>
  [...within.querySelectorAll('option')].map((option) => `${option.value} ${option.textContent}`);

// Node and the browser carry their own locale data. Chrome names FK "Falkland Islands (Islas
// Malvinas)" where Node says "Falkland Islands", so the page made on the server did not hydrate.
it('hydrates the same country names and order in a browser that names countries differently', () => {
  const container = document.createElement('div');
  container.innerHTML = renderToString(page);
  document.body.append(container);
  const served = originOptions(container);
  expect(served).toContain('FK Falkland Islands');

  // The browser: another name for every country, and another order of the names.
  vi.spyOn(Intl.DisplayNames.prototype, 'of').mockImplementation(
    (code) => `${[...code].reverse().join('')} (browser)`,
  );
  const failures: unknown[] = [];
  act(() => {
    root = hydrateRoot(container, page, { onRecoverableError: (error) => failures.push(error) });
  });

  expect(failures).toEqual([]);
  expect(originOptions(container)).toEqual(served);
});
