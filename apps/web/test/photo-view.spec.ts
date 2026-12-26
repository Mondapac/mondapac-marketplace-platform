import { describe, expect, it } from 'vitest';
import {
  FITTED,
  held,
  largestScale,
  scaledAt,
  stepScale,
  visiblePart,
  type PhotoBox,
} from '../src/product/photo-view.ts';

// The geometry of the lightbox's zoom.

const box: PhotoBox = {
  width: 400,
  height: 300,
  area: { left: -250, right: 250, top: -200, bottom: 200 },
};

describe('the zoom steps', () => {
  it('go up to the real size of the file, at least 200%', () => {
    expect(largestScale(2048, 512)).toBe(4);
    expect(largestScale(600, 512)).toBe(2);
    expect(largestScale(0, 0)).toBe(2);
  });

  it('are 100, 150, 200% and the largest, and leave out a step next to the largest', () => {
    const up = (max: number) => {
      const seen = [1];
      for (let i = 0; i < 6; i += 1) seen.push(stepScale(seen.at(-1)!, 1, max));
      return [...new Set(seen)];
    };
    expect(up(4)).toEqual([1, 1.5, 2, 4]);
    expect(up(2)).toEqual([1, 1.5, 2]);
    expect(up(2.1)).toEqual([1, 1.5, 2.1]);
    expect(stepScale(2.7, -1, 4)).toBe(2);
    expect(stepScale(1, -1, 4)).toBe(1);
  });
});

describe('the place of the photo', () => {
  it('keeps the point that was pressed where it is', () => {
    const view = scaledAt(FITTED, 2, 100, -50);
    // The point is 100 right of the middle in the fitted photo, and still 100 right of it on screen.
    expect(view.x + 100 * 2).toBe(100);
    expect(view.y + -50 * 2).toBe(-50);
  });

  it('never shows a gap where the photo is larger than the area', () => {
    expect(held({ scale: 2, x: 900, y: -900 }, box)).toEqual({ scale: 2, x: 150, y: -100 });
  });

  it('keeps a side that still fits in the middle, and a fitted photo in its place', () => {
    expect(held({ scale: 1.2, x: 30, y: 30 }, box)).toEqual({ scale: 1.2, x: 0, y: 0 });
    expect(held({ scale: 0.8, x: 30, y: 30 }, box)).toEqual({ scale: 0.8, x: 0, y: 0 });
  });

  it('does not jump where the area is not around the stage, as on a phone', () => {
    const phone: PhotoBox = {
      width: 400,
      height: 300,
      area: { left: -200, right: 200, top: -300, bottom: 420 },
    };
    const height = (scale: number) => held({ scale, x: 0, y: 0 }, phone).y;
    expect(height(1.5)).toBe(0);
    expect(Math.abs(height(2.39) - height(2.41))).toBeLessThan(5);
  });

  it('tells the mini map which part is in view', () => {
    expect(visiblePart(FITTED, box)).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
    const part = visiblePart({ scale: 2, x: 150, y: 0 }, box);
    expect(part.left).toBe(0);
    expect(part.right).toBeCloseTo(0.625);
    expect(part.top).toBeCloseTo(1 / 6);
  });
});
