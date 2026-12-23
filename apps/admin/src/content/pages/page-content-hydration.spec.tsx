// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { PageContent } from './page-content.tsx';
import { layoutPage } from './test-data.ts';

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const content = (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <PageContent page={layoutPage()} canEdit csrfToken="csrf-1" zone="Australia/Brisbane" />
  </NextIntlClientProvider>
);

// Without an id, dnd-kit numbers its drag contexts with a counter that a server process keeps
// between requests, so the second page made on a server did not match a fresh browser.
it('hydrates without a mismatch on a server that has already rendered the page', () => {
  const first = renderToString(content);
  const second = renderToString(content);
  expect(first).toContain('aria-describedby="page-sections-dnd"');
  expect(second).toBe(first);

  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const container = document.createElement('div');
  container.innerHTML = second;
  document.body.append(container);
  const failures: unknown[] = [];
  act(() => {
    root = hydrateRoot(container, content, { onRecoverableError: (e) => failures.push(e) });
  });
  expect(failures).toEqual([]);
  expect(errors.mock.calls).toEqual([]);
});
