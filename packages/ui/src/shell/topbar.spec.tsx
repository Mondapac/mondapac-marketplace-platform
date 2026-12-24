// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Topbar } from './topbar.tsx';

afterEach(cleanup);

describe('Topbar', () => {
  it('names the page on phones by default', () => {
    render(<Topbar pageTitle="Orders" />);
    const phoneName = screen.getAllByText('Orders').find((node) => node.tagName === 'P');
    expect(phoneName?.className).toContain('md:hidden');
  });

  it('drops the phone page name when asked, so the icons keep the width (BUG-047)', () => {
    render(
      <Topbar pageTitle="Orders" hidePhoneTitle actions={<button type="button">Help</button>} />,
    );
    expect(screen.getAllByText('Orders').some((node) => node.tagName === 'P')).toBe(false);
    // The breadcrumb for tablets and up still names the page.
    expect(screen.getByRole('listitem', { hidden: true }).textContent).toBe('Orders');
    expect(screen.getByRole('button', { name: 'Help' })).toBeTruthy();
  });

  it('shows a status once, before the actions, and only then marks the extra phone row', () => {
    const { container, rerender } = render(
      <Topbar
        pageTitle="Orders"
        status={<button type="button">Open</button>}
        actions={<button type="button">Help</button>}
      />,
    );
    expect(screen.getAllByRole('button').map((node) => node.textContent)).toEqual(['Open', 'Help']);
    expect(container.querySelector('[data-status-row]')).not.toBeNull();
    rerender(<Topbar pageTitle="Orders" status={null} />);
    expect(container.querySelector('[data-status-row]')).toBeNull();
  });
});
