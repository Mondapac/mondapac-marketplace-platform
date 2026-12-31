// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArrowRow } from '../src/slider/arrow-row.tsx';

// The arrows of a sliding row are a mouse's only way along it (its scrollbar is hidden): they are
// there exactly while the row holds more than it shows, and they move it along the reading order.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function row(content: number, dir: 'ltr' | 'rtl' = 'ltr') {
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(content);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
  const scrollBy = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollBy', { value: scrollBy, configurable: true });
  const { container } = render(
    <div dir={dir}>
      <ArrowRow previous="Back" next="On" className="cats" list={false}>
        <a href="/c/a">A</a>
      </ArrowRow>
    </div>,
  );
  return { scrollBy, scroller: container.querySelector<HTMLElement>('.cats')! };
}

describe('ArrowRow', () => {
  it('draws no arrows while all of the row shows', () => {
    row(400);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it.each([
    ['ltr', 360, 600],
    ['rtl', -360, -600],
  ] as const)('moves along the reading order (%s) and stops at its end', (dir, left, end) => {
    const { scrollBy, scroller } = row(1000, dir);
    const back = screen.getByRole('button', { name: 'Back' });
    const on = screen.getByRole('button', { name: 'On' });
    expect(back.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(back);
    expect(scrollBy).not.toHaveBeenCalled();
    fireEvent.click(on);
    expect(scrollBy.mock.calls).toEqual([[expect.objectContaining({ left })]]);
    scroller.scrollLeft = end;
    fireEvent.scroll(scroller);
    expect(on.getAttribute('aria-disabled')).toBe('true');
    expect(back.getAttribute('aria-disabled')).toBe('false');
  });
});
