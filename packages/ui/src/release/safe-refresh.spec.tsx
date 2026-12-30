// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createContext, useContext, useState, useTransition } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isRefreshHeld, SafeRefresh } from './safe-refresh.tsx';

const Router = createContext<{ refresh: () => void } | null>(null);
const refresh = vi.fn();
const onHeld = vi.fn();
const fetched = vi.fn<() => Promise<Response>>();

function Page() {
  const router = useContext(Router);
  const [open, setOpen] = useState(true);
  const [pending, start] = useTransition();
  return (
    <>
      <button onClick={() => router?.refresh()}>Refresh</button>
      <button onClick={() => start(() => router?.refresh())}>Refresh and wait</button>
      {pending ? <p>Working</p> : null}
      <button onClick={() => setOpen(false)}>Close</button>
      <input aria-label="Search" type="search" />
      {open ? <input aria-label="Note" /> : null}
    </>
  );
}

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
const type = (name: string, value: string) =>
  fireEvent.input(screen.getByLabelText(name), { target: { value } });

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  render(
    <Router value={{ refresh }}>
      <SafeRefresh router={Router} buildId="a" onHeld={onHeld}>
        <Page />
      </SafeRefresh>
    </Router>,
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('refreshes at once, with no question to the server, when nothing is typed', async () => {
  type('Search', 'milk');
  await press('Refresh');
  type('Note', 'x');
  type('Note', '');
  await press('Refresh');
  type('Note', 'x');
  await press('Close');
  await press('Refresh');
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(fetched).not.toHaveBeenCalled();
});

it('refreshes a page with typed text while the server runs the same build', async () => {
  fetched.mockResolvedValue(new Response('a'));
  type('Note', 'half a sentence');
  await press('Refresh');
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(onHeld).not.toHaveBeenCalled();
});

it('keeps the page on another build, and says so once unless the reader presses again', async () => {
  fetched.mockImplementation(() => Promise.resolve(new Response('b')));
  type('Note', 'half a sentence');
  await press('Refresh');
  await vi.waitFor(() => expect(onHeld).toHaveBeenCalledTimes(1));
  expect(isRefreshHeld()).toBe(true);
  await press('Refresh');
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
  expect(onHeld).toHaveBeenCalledTimes(1);
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  await press('Refresh');
  await vi.waitFor(() => expect(onHeld).toHaveBeenCalledTimes(2));
  expect(refresh).not.toHaveBeenCalled();
});

it.each([
  ['a server that is down', () => Promise.resolve(new Response('a', { status: 502 }))],
  ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
])('waits quietly on %s and refreshes when it answers again', async (_, answer) => {
  fetched.mockImplementationOnce(answer);
  type('Note', 'half a sentence');
  await press('Refresh');
  await vi.waitFor(() => expect(isRefreshHeld()).toBe(true));
  expect(refresh).not.toHaveBeenCalled();
  fetched.mockImplementation(() => Promise.resolve(new Response('a')));
  act(() => void window.dispatchEvent(new Event('online')));
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(isRefreshHeld()).toBe(false);
  expect(onHeld).not.toHaveBeenCalled();
});

it("keeps a caller's own pending state while it asks", async () => {
  let answer: (response: Response) => void = () => undefined;
  fetched.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  type('Note', 'half a sentence');
  await press('Refresh and wait');
  expect(screen.getByText('Working')).toBeTruthy();
  await act(async () => {
    answer(new Response('a'));
    await Promise.resolve();
  });
  await vi.waitFor(() => expect(screen.queryByText('Working')).toBeNull());
  expect(refresh).toHaveBeenCalledTimes(1);
});
