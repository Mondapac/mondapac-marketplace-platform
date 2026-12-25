import { describe, expect, it } from 'vitest';
import { pushSupport } from '../src/push/support.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari';
const facts = { userAgent: MAC, maxTouchPoints: 0, standalone: false, push: false };

describe('pushSupport', () => {
  it('takes any browser that has all it needs', () => {
    expect(pushSupport({ ...facts, push: true })).toBe('supported');
    expect(pushSupport({ ...facts, userAgent: IPHONE, standalone: true, push: true })).toBe(
      'supported',
    );
  });

  it('sends an iPhone, and an iPad that says it is a Mac, to the Home Screen first', () => {
    expect(pushSupport({ ...facts, userAgent: IPHONE, maxTouchPoints: 5 })).toBe('home-screen');
    expect(pushSupport({ ...facts, maxTouchPoints: 5 })).toBe('home-screen');
  });

  it('asks an old iPhone, already opened from its icon, for an update', () => {
    expect(pushSupport({ ...facts, userAgent: IPHONE, standalone: true })).toBe('ios-too-old');
  });

  it('knows a browser that cannot', () => {
    expect(pushSupport(facts)).toBe('unsupported');
  });
});
