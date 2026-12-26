// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));

import { ShellLoading } from './shell-loading.tsx';

afterEach(cleanup);

describe('ShellLoading', () => {
  it.each([
    ['/account-setup/store', false],
    ['/account-setup', true],
    ['/orders', true],
  ])('%s waits with the panel around it: %s', (path, panel) => {
    at.path = path;
    render(
      <ShellLoading label="Loading the page">
        <p>the panel</p>
      </ShellLoading>,
    );
    expect(screen.queryByText('the panel') !== null).toBe(panel);
    expect(screen.queryByRole('status') === null).toBe(panel);
  });
});
