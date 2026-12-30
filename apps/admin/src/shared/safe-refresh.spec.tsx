// @vitest-environment jsdom
import { Toaster } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useContext, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { GET } from '../../app/api/build/route.ts';
import messages from '../../messages/en.json';
import { SafeRefresh } from './safe-refresh.tsx';

const refresh = vi.fn();
const router = { refresh } as unknown as ComponentProps<typeof AppRouterContext>['value'];

function Page() {
  const inside = useContext(AppRouterContext);
  return (
    <>
      <textarea aria-label="Note" />
      <button onClick={() => inside?.refresh()}>Refresh</button>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('keeps typed text in a tab of an older build and offers Reload page', async () => {
  vi.stubEnv('NEXT_PUBLIC_BUILD_ID', 'newer');
  const answer = GET();
  expect(answer.headers.get('cache-control')).toBe('no-store');
  vi.stubGlobal('fetch', () => Promise.resolve(answer));
  vi.stubEnv('NEXT_PUBLIC_BUILD_ID', 'older');
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AppRouterContext value={router}>
        <SafeRefresh>
          <Page />
        </SafeRefresh>
        <Toaster labels={{ region: 'Notifications', close: 'Close' }} />
      </AppRouterContext>
    </NextIntlClientProvider>,
  );
  fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'half a sentence' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect((await screen.findByRole('status')).textContent).toContain('This page is out of date');
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  expect(refresh).not.toHaveBeenCalled();
});
