import { describe, expect, it } from 'vitest';
import { hintsOf, measureGrey, type HintMetrics } from './photo-hints.ts';

const good: HintMetrics = {
  longestSide: 1600,
  laplacianVariance: 300,
  meanLuma: 140,
  veryLight: 0.1,
  notLight: 0.8,
  veryDark: 0.05,
};

describe('live photo hints (photo studio 4b)', () => {
  it('has none for a sharp, well lit, large photo', () => {
    expect(hintsOf(good)).toEqual([]);
  });

  it('separates too small (under 500) from small (under 1000), as the server does', () => {
    expect(hintsOf({ ...good, longestSide: 499 })).toEqual(['too-small']);
    expect(hintsOf({ ...good, longestSide: 500 })).toEqual(['small']);
    expect(hintsOf({ ...good, longestSide: 999 })).toEqual(['small']);
    expect(hintsOf({ ...good, longestSide: 1000 })).toEqual([]);
  });

  it('calls a flat picture blurry and a dim one dark', () => {
    expect(hintsOf({ ...good, laplacianVariance: 19.9 })).toEqual(['blurry']);
    expect(hintsOf({ ...good, laplacianVariance: 20 })).toEqual([]);
    expect(hintsOf({ ...good, meanLuma: 54 })).toEqual(['dark']);
    expect(hintsOf({ ...good, veryDark: 0.7 })).toEqual(['dark']);
  });

  it('calls only a burnt-out picture bright, never a white background with a product', () => {
    const white = { ...good, meanLuma: 245, veryLight: 0.85, notLight: 0.1 };
    expect(hintsOf(white)).toEqual([]);
    expect(hintsOf({ ...white, notLight: 0.01 })).toEqual(['bright']);
  });

  it('measures grey values: a flat mid-grey picture is blurry, not dark or bright', () => {
    const grey = new Uint8Array(64 * 64).fill(128);
    const metrics = measureGrey(grey, 64, 64, 64);
    expect(metrics.laplacianVariance).toBe(0);
    expect(metrics.meanLuma).toBe(128);
    expect(hintsOf({ ...metrics, longestSide: 1600 })).toEqual(['blurry']);
  });

  it('measures a sharp chequerboard as sharp', () => {
    const grey = new Uint8Array(64 * 64).map((_, i) =>
      ((i % 64) + Math.floor(i / 64)) % 2 === 0 ? 20 : 230,
    );
    expect(measureGrey(grey, 64, 64, 64).laplacianVariance).toBeGreaterThan(20);
  });

  it('does not call a picture too small to measure blurry', () => {
    expect(measureGrey(new Uint8Array(4), 2, 2, 2).laplacianVariance).toBe(
      Number.POSITIVE_INFINITY,
    );
  });
});
