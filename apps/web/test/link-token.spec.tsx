// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLinkToken } from '../src/account/link-token.ts';

function Probe() {
  const link = useLinkToken();
  return <p data-testid="state">{link.state === 'present' ? `token:${link.token}` : link.state}</p>;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('useLinkToken', () => {
  it('reads the fragment and removes it from the address bar', () => {
    window.history.replaceState(null, '', '/reset-password?x=1#abc123');
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('token:abc123');
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?x=1');
  });

  it('still has the token when effects run twice (StrictMode in development)', () => {
    window.history.replaceState(null, '', '/reset-password#abc123');
    render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    );
    expect(screen.getByTestId('state').textContent).toBe('token:abc123');
  });

  it('keeps the history entry of the router, then tells the router the clean address', async () => {
    window.history.replaceState({ __NA: true }, '', '/reset-password#abc123');
    const replace = vi.spyOn(window.history, 'replaceState');
    render(<Probe />);
    expect(replace.mock.calls).toEqual([[{ __NA: true }, '', '/reset-password']]);
    await vi.waitFor(() =>
      expect(replace.mock.calls.at(-1)).toEqual([null, '', '/reset-password']),
    );
    replace.mockRestore();
  });

  it('reports a missing token when there is no fragment', () => {
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('missing');
  });
});
