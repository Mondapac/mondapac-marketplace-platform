// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useVisibleRoom } from '../src/popup/use-visible-room.ts';

// The sign-up popup stays in the part of the screen a phone's keyboard leaves free.

function stubViewport(height: number) {
  const view = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: view, configurable: true });
  return (next: Partial<{ height: number; offsetTop: number; scale: number }>) => {
    act(() => {
      Object.assign(view, next);
      view.dispatchEvent(new Event('resize'));
    });
  };
}

function Sheet() {
  const scrim = useRef<HTMLDivElement>(null);
  useVisibleRoom(scrim);
  return (
    <div data-testid="scrim" ref={scrim}>
      <div className="pu-scroll" data-testid="scroll">
        <form>
          <div className="ac-fld">
            <input aria-label="Email" />
          </div>
          <button type="submit">Send</button>
        </form>
      </div>
    </div>
  );
}

const at = (element: Element, top: number, bottom: number) => {
  element.getBoundingClientRect = () => new DOMRect(0, top, 300, bottom - top);
};
const room = () => {
  const { style } = screen.getByTestId('scrim');
  return ['visible', 'over', 'under'].map((name) => style.getPropertyValue(`--pu-${name}`));
};

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
});

describe('useVisibleRoom', () => {
  it('hands the CSS what the keyboard leaves, and nothing while the page is pinched larger', () => {
    const change = stubViewport(568);
    render(<Sheet />);
    Object.defineProperty(screen.getByTestId('scrim'), 'clientHeight', { value: 568 });
    change({ height: 568 });
    expect(room()).toEqual(['568px', '0px', '0px']);
    change({ height: 290, offsetTop: 20 });
    expect(room()).toEqual(['290px', '20px', '258px']);
    change({ scale: 1.5 });
    expect(room()).toEqual(['', '', '']);
  });

  it('brings the field and its button into sight, the field first', () => {
    stubViewport(290);
    render(<Sheet />);
    const scroll = screen.getByTestId('scroll');
    const field = document.querySelector('.ac-fld')!;
    at(scroll, 30, 290);
    at(field, 280, 330);
    at(screen.getByRole('button'), 340, 390);
    fireEvent.focusIn(screen.getByLabelText('Email'));
    expect(scroll.scrollTop).toBe(0);
    screen.getByLabelText('Email').focus();
    // The button's lower edge and a little air: 390 + 12 - 290.
    expect(scroll.scrollTop).toBe(112);
    at(field, 10, 60);
    at(screen.getByRole('button'), 70, 120);
    fireEvent.focusIn(screen.getByLabelText('Email'));
    expect(scroll.scrollTop).toBe(80);
  });

  it('lets go when the window closes, and asks nothing of a browser without a visual viewport', () => {
    const change = stubViewport(568);
    const { unmount } = render(<Sheet />);
    const { style } = screen.getByTestId('scrim');
    unmount();
    change({ height: 290 });
    expect(style.getPropertyValue('--pu-visible')).toBe('568px');
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
    render(<Sheet />);
    expect(room()).toEqual(['', '', '']);
  });
});
