// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from './geo.ts';
import { useGestures } from './use-map-view.ts';

// Whose a gesture over the map is: the page's or the map's.

const FIRST: View = { zoom: 6, centre: [20, 10] };
const show = vi.fn<(view: View) => void>();
const hint = vi.fn();

function Picture() {
  const ref = useRef<HTMLDivElement>(null);
  useGestures(ref, { width: 800, height: 560 }, { view: FIRST, show, moveTo: show }, hint);
  return (
    <div ref={ref} data-testid="map">
      <button type="button">circle</button>
    </div>
  );
}

const finger = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', id: number, x: number) => {
  // jsdom has no pointer events: a mouse event with the fields the map reads.
  const event = new MouseEvent(type.toLowerCase(), { bubbles: true, clientX: x, clientY: 100 });
  Object.assign(event, { pointerId: id, pointerType: 'touch' });
  fireEvent(screen.getByTestId('map'), event);
};

beforeEach(() => {
  show.mockReset();
  hint.mockReset();
  render(<Picture />);
});
afterEach(cleanup);

describe('gestures over the map', () => {
  it('leaves one finger to the page and says that two move the map', () => {
    finger('pointerDown', 1, 100);
    finger('pointerMove', 1, 160);
    expect(show).not.toHaveBeenCalled();
    expect(hint).toHaveBeenCalled();
  });

  it('moves and zooms with two fingers', () => {
    finger('pointerDown', 1, 100);
    finger('pointerDown', 2, 200);
    finger('pointerMove', 2, 300);
    expect(hint).not.toHaveBeenCalled();
    expect(show.mock.lastCall![0].zoom).toBeCloseTo(7);
  });

  it('leaves the wheel to the page until Ctrl is held or the map has the focus', () => {
    const map = screen.getByTestId('map');
    // `fireEvent` answers false for an event the map kept from the page.
    expect(fireEvent.wheel(map, { deltaY: -100 })).toBe(true);
    expect(show).not.toHaveBeenCalled();
    expect(fireEvent.wheel(map, { deltaY: -100, ctrlKey: true })).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
    screen.getByRole('button').focus();
    expect(fireEvent.wheel(map, { deltaY: -100 })).toBe(false);
    expect(show).toHaveBeenCalledTimes(2);
  });
});
