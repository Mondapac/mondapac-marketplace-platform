// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useContext, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { SafeRefresh } from '../src/errors/safe-refresh.tsx';

const refresh = vi.fn();
const router = { refresh } as unknown as ComponentProps<typeof AppRouterContext>['value'];

function Page() {
  const inside = useContext(AppRouterContext);
  return (
    <>
      <textarea aria-label="Message" />
      <input aria-label="Order number" />
      <button onClick={() => inside?.refresh()}>Refresh</button>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps the typed message in a tab of an older build, says so, and can be hidden', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('a newer build')));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AppRouterContext value={router}>
        <SafeRefresh>
          <Page />
        </SafeRefresh>
      </AppRouterContext>
    </NextIntlClientProvider>,
  );
  const message = screen.getByLabelText<HTMLTextAreaElement>('Message');
  message.focus();
  fireEvent.input(message, { target: { value: 'My order is late.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  // The region is there before its words, so that they are announced.
  const region = screen.getByRole('status');
  expect(region.textContent).toBe('');
  expect(await screen.findByRole('button', { name: 'Reload page' })).toBeTruthy();
  expect(region.textContent).toContain('This page is out of date');
  // The buyer went on in another field before Hide.
  const order = screen.getByLabelText('Order number');
  order.focus();
  const hide = screen.getByRole('button', { name: 'Hide' });
  hide.focus();
  fireEvent.click(hide);
  expect(region.textContent).toBe('');
  expect(document.activeElement).toBe(order);
  expect(message.value).toBe('My order is late.');
  expect(refresh).not.toHaveBeenCalled();
});
