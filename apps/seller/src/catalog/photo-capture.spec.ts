import { describe, expect, it } from 'vitest';
import { captureHintsOf, meanOf, motionBetween } from './photo-capture.ts';

const flat = (value: number) => new Uint8Array(100).fill(value);

describe('live camera checks (photo studio 4c)', () => {
  it('has no hint for a bright, steady picture', () => {
    expect(captureHintsOf([flat(150), flat(150), flat(151)])).toEqual([]);
    expect(captureHintsOf([])).toEqual([]);
  });

  it('warns about low light from the newest frame', () => {
    expect(captureHintsOf([flat(150), flat(59)])).toContain('low-light');
    expect(captureHintsOf([flat(40), flat(60)])).not.toContain('low-light');
  });

  it('warns about shaking only when two of the last comparisons are large', () => {
    const one = [flat(100), flat(100), flat(140)];
    expect(captureHintsOf(one)).not.toContain('shaky');
    const two = [flat(100), flat(140), flat(100), flat(140)];
    expect(captureHintsOf(two)).toContain('shaky');
  });

  it('measures the mean and the movement between frames', () => {
    expect(meanOf(new Uint8Array([0, 100, 200]))).toBe(100);
    expect(meanOf(new Uint8Array())).toBe(0);
    expect(motionBetween(flat(10), flat(30))).toBe(20);
    expect(motionBetween(flat(10), new Uint8Array(3))).toBe(0);
  });
});
