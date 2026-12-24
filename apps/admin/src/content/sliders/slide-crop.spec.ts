import { describe, expect, it } from 'vitest';
import {
  croppedSize,
  focusAt,
  largestFrame,
  movedCrop,
  objectPosition,
  scaledCrop,
  tooSmallToSend,
} from './slide-crop.ts';

describe('the part of a picture that is sent', () => {
  it('starts as the largest frame of the shape, in the middle', () => {
    expect(largestFrame(1600, 600, 'wide')).toEqual({ width: 1, height: 1 });
    const square = scaledCrop(1000, 1000, 'wide', 1);
    expect(square.width).toBe(1);
    expect(square.height).toBeCloseTo(0.375);
    expect(square.y).toBeCloseTo(0.3125);
    const tall = scaledCrop(2000, 1000, 'tall', 1);
    expect(tall.height).toBe(1);
    expect(tall.width).toBeCloseTo(0.4);
    expect(tall.x).toBeCloseTo(0.3);
  });

  it('keeps its middle when made smaller, and never leaves the picture', () => {
    const start = movedCrop(scaledCrop(3000, 1125, 'wide', 0.5), -1, -1);
    expect(start).toMatchObject({ x: 0, y: 0 });
    const smaller = scaledCrop(3000, 1125, 'wide', 0.4, start);
    expect(smaller.x).toBeGreaterThanOrEqual(0);
    expect(smaller.x + smaller.width / 2).toBeCloseTo(0.25);
    const larger = scaledCrop(3000, 1125, 'wide', 1, smaller);
    expect(larger).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
    // Not smaller than the least frame.
    expect(scaledCrop(3000, 1125, 'wide', 0.01).width).toBeCloseTo(0.3);
    expect(movedCrop(larger, 0.5, 0.5)).toMatchObject({ x: 0, y: 0 });
  });

  it('keeps the shape of a whole popup between a square and 4:3', () => {
    expect(largestFrame(1200, 1000, 'popup')).toEqual({ width: 1, height: 1 });
    expect(largestFrame(2000, 1000, 'popup').width).toBeCloseTo(2 / 3);
    expect(largestFrame(1000, 2000, 'popup')).toEqual({ width: 1, height: 0.5 });
  });

  it('knows the least the library takes of each shape', () => {
    expect(tooSmallToSend({ width: 959, height: 360 }, 'wide')).toBe(true);
    expect(tooSmallToSend({ width: 800, height: 600 }, 'popup')).toBe(false);
    expect(tooSmallToSend({ width: 640, height: 800 }, 'popup-phone')).toBe(false);
    expect(tooSmallToSend({ width: 640, height: 799 }, 'popup-phone')).toBe(true);
  });

  it('says its size in pixels', () => {
    expect(croppedSize(scaledCrop(2000, 750, 'wide', 0.5), 2000, 750)).toEqual({
      width: 1000,
      height: 375,
    });
  });
});

describe('the point that stays in view', () => {
  it('is a whole percent inside the picture', () => {
    expect(focusAt(-4, 100.6)).toEqual({ x: 0, y: 100 });
    expect(focusAt(33.4, 66.5)).toEqual({ x: 33, y: 67 });
    expect(objectPosition({ x: 20, y: 80 })).toBe('20% 80%');
  });
});
