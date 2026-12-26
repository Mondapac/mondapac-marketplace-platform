// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { expectNextHeading, SetupHeading } from './heading-focus.tsx';

afterEach(cleanup);
const heading = () => screen.getByRole('heading', { level: 1 });

describe('SetupHeading', () => {
  it('leaves the focus alone on a page that opens by itself', () => {
    render(<SetupHeading title="Your business" />);
    expect(document.activeElement).toBe(document.body);
  });

  it('takes the focus once when the page before it is gone', () => {
    expectNextHeading();
    const { rerender } = render(<SetupHeading key="1" title="Your store" />);
    expect(document.activeElement).toBe(heading());
    heading().blur();
    rerender(<SetupHeading key="2" title="Where you work" />);
    expect(document.activeElement).toBe(document.body);
  });

  it('does not take it from someone who is in the menu by then', () => {
    render(<button>Menu</button>);
    screen.getByRole('button').focus();
    expectNextHeading();
    render(<SetupHeading title="Your store" />);
    expect(document.activeElement).toBe(screen.getByRole('button'));
  });
});
