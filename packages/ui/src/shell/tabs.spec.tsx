// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tabs, tabIdOf } from './tabs.tsx';

afterEach(cleanup);

const items = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
];

function Switcher() {
  const [active, setActive] = useState('a');
  return (
    <>
      <Tabs label="Sections" items={items} activeId={active} onSelect={setActive} panelId="p" />
      <div id="p" role="tabpanel" aria-labelledby={tabIdOf('p', active)}>
        {active}
      </div>
    </>
  );
}

describe('Tabs', () => {
  it('draws a tab icon as decoration only: the label stays the name', () => {
    render(
      <Tabs
        label="Sections"
        items={[...items, { id: 'd', label: 'Cost', icon: 'lock' }]}
        activeId="a"
        onSelect={() => undefined}
        panelId="p"
      />,
    );
    const tab = screen.getByRole('tab', { name: 'Cost' });
    expect(tab.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('keeps toggle buttons without a panel id', () => {
    render(<Tabs label="Sections" items={items} activeId="b" onSelect={() => undefined} />);
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Beta' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('is an ARIA tab list with a panel id: one tab stop, arrow keys, Home and End', () => {
    render(<Switcher />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeTruthy();
    const alpha = screen.getByRole('tab', { name: 'Alpha' });
    expect(alpha.getAttribute('aria-selected')).toBe('true');
    expect(alpha.getAttribute('aria-controls')).toBe('p');
    expect(alpha.tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: 'Beta' }).tabIndex).toBe(-1);
    expect(screen.getByRole('tabpanel', { name: 'Alpha' })).toBeTruthy();

    fireEvent.keyDown(alpha, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Beta' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Beta' }));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tabpanel', { name: 'Gamma' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Gamma' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true');
  });

  describe('overflow arrows', () => {
    // jsdom has no layout: give the row a size and a scroll position.
    const sizeRow = (scrollWidth: number, clientWidth: number, scrollLeft: number) => {
      const row = screen.getByRole('tablist', { name: 'Sections' });
      Object.defineProperty(row, 'scrollWidth', { configurable: true, value: scrollWidth });
      Object.defineProperty(row, 'clientWidth', { configurable: true, value: clientWidth });
      row.scrollLeft = scrollLeft;
      fireEvent.scroll(row);
      return row;
    };
    const names = () =>
      screen
        .queryAllByRole('button', { hidden: true })
        .map((button) => button.getAttribute('aria-label'))
        .filter((name) => name?.startsWith('Scroll tabs'));

    it('centres the current tab again when a count widens the labels', () => {
      const scrollBy = vi.fn();
      Object.defineProperty(HTMLElement.prototype, 'scrollBy', {
        configurable: true,
        value: scrollBy,
      });
      const rect = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function rectOf(this: HTMLElement) {
          return { left: this.tagName === 'BUTTON' ? 400 : 0, width: 100 } as DOMRect;
        });
      const row = (label: string) => (
        <Tabs
          label="Views"
          items={[
            { id: 'a', label: 'All' },
            { id: 'b', label },
          ]}
          activeId="b"
        />
      );
      const view = render(row('Restricted'));
      scrollBy.mockClear();
      view.rerender(row('Restricted'));
      expect(scrollBy).not.toHaveBeenCalled();
      view.rerender(row('Restricted (3)'));
      expect(scrollBy).toHaveBeenCalledWith({ left: 400 });
      // The user scrolled the row: a new count leaves it alone.
      scrollBy.mockClear();
      screen.getByRole('button', { name: 'Restricted (3)' }).parentElement!.scrollLeft = 120;
      view.rerender(row('Restricted (4)'));
      expect(scrollBy).not.toHaveBeenCalled();
      rect.mockRestore();
      delete (HTMLElement.prototype as { scrollBy?: unknown }).scrollBy;
    });

    it('shows no arrows when every tab fits', () => {
      render(<Switcher />);
      sizeRow(300, 300, 0);
      expect(names()).toEqual([]);
    });

    it('shows only the arrow on the side that has hidden tabs', () => {
      render(<Switcher />);
      const row = sizeRow(600, 300, 0);
      expect(names()).toEqual(['Scroll tabs right']);
      sizeRow(600, 300, 150);
      expect(names()).toEqual(['Scroll tabs left', 'Scroll tabs right']);
      sizeRow(600, 300, 300);
      expect(names()).toEqual(['Scroll tabs left']);
      expect(row).toBeTruthy();
    });

    it('keeps the arrows out of the tab order and scrolls the row on click', () => {
      render(<Switcher />);
      const row = sizeRow(600, 300, 0);
      const scrollBy = vi.fn();
      row.scrollBy = scrollBy;
      const arrow = screen.getByRole('button', { name: 'Scroll tabs right', hidden: true });
      expect(arrow.tabIndex).toBe(-1);
      fireEvent.click(arrow);
      expect(scrollBy).toHaveBeenCalledWith({ left: 240, behavior: 'smooth' });
    });

    it('swaps the sides in a right-to-left row', () => {
      render(
        <div dir="rtl">
          <Switcher />
        </div>,
      );
      // Scrolled 0 from the start (the right edge): the hidden tabs are on the left.
      sizeRow(600, 300, 0);
      expect(names()).toEqual(['Scroll tabs left']);
      sizeRow(600, 300, -300);
      expect(names()).toEqual(['Scroll tabs right']);
    });
  });
});
