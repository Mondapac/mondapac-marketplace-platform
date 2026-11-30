import { isLargeShare, isRepeatRelease } from './hoarding-alerts';

describe('hoarding alerts (inventory design 5.4)', () => {
  it('large share: at least 50% of the sellable and at least 5 units', () => {
    expect(isLargeShare(5, 10)).toBe(true);
    expect(isLargeShare(6, 10)).toBe(true);
    expect(isLargeShare(4, 8)).toBe(false); // half, but fewer than 5 units
    expect(isLargeShare(5, 11)).toBe(false); // under half
    expect(isLargeShare(5, 5)).toBe(true);
    expect(isLargeShare(10, 0)).toBe(false); // nothing was sellable: not a share
  });

  it('repeat release: 3 or more earlier abandoned holds', () => {
    expect(isRepeatRelease(2)).toBe(false);
    expect(isRepeatRelease(3)).toBe(true);
    expect(isRepeatRelease(10)).toBe(true);
  });
});
