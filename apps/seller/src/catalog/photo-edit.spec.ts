import { describe, expect, it } from 'vitest';
import {
  isUnedited,
  keptRect,
  NO_EDIT,
  NO_TRIM,
  squareTrim,
  turned,
  turnedSize,
  withTrim,
} from './photo-edit.ts';

describe('photo edits (photo studio 4a)', () => {
  it('turns in quarter turns, round the circle both ways, and starts the trim again', () => {
    const trimmed = withTrim(NO_EDIT, 'left', 0.2);
    expect(turned(trimmed, 1)).toEqual({ turns: 1, trim: NO_TRIM });
    expect(turned(NO_EDIT, -1).turns).toBe(3);
    expect(turned({ turns: 3, trim: NO_TRIM }, 1).turns).toBe(0);
  });

  it('swaps width and height on an odd turn', () => {
    expect(turnedSize(1200, 800, 1)).toEqual({ width: 800, height: 1200 });
    expect(turnedSize(1200, 800, 2)).toEqual({ width: 1200, height: 800 });
  });

  it('never lets the trim take more than 90% or leave less than 10% of an axis', () => {
    expect(withTrim(NO_EDIT, 'left', 5).trim.left).toBe(0.9);
    expect(withTrim(NO_EDIT, 'left', -1).trim.left).toBe(0);
    expect(withTrim(NO_EDIT, 'left', Number.NaN).trim.left).toBe(0);
    const right = withTrim(NO_EDIT, 'right', 0.6);
    expect(withTrim(right, 'left', 0.9).trim.left).toBeCloseTo(0.3);
  });

  it('measures the part kept in pixels of the turned photo', () => {
    const edit = withTrim(turned(NO_EDIT, 1), 'top', 0.25);
    expect(keptRect(1200, 800, edit)).toEqual({ x: 0, y: 300, width: 800, height: 900 });
  });

  it('finds the largest centred square, wide or tall', () => {
    const wide = squareTrim(1200, 800);
    expect(keptRect(1200, 800, { turns: 0, trim: wide })).toEqual({
      x: 200,
      y: 0,
      width: 800,
      height: 800,
    });
    const tall = squareTrim(800, 1200);
    expect(keptRect(800, 1200, { turns: 0, trim: tall })).toEqual({
      x: 0,
      y: 200,
      width: 800,
      height: 800,
    });
    expect(squareTrim(500, 500)).toEqual(NO_TRIM);
  });

  it('knows an untouched edit', () => {
    expect(isUnedited(NO_EDIT)).toBe(true);
    expect(isUnedited(turned(NO_EDIT, 1))).toBe(false);
    expect(isUnedited(withTrim(NO_EDIT, 'top', 0.1))).toBe(false);
  });
});
