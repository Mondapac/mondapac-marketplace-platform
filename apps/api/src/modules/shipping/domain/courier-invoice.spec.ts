import { gstFitsTotal } from './courier-invoice';

describe('the GST of a whole invoice', () => {
  it.each([
    [0n, 1100n, true],
    [0n, 0n, true],
    [100n, 1100n, true],
    [1099n, 1100n, true],
    [1100n, 1100n, false],
    [-1n, 1100n, false],
    [1n, 0n, false],
    [-100n, -1100n, true],
    [-1100n, -1100n, false],
    [100n, -1100n, false],
  ])('%s of a total of %s fits: %s', (gst, total, fits) => {
    expect(gstFitsTotal(gst, total)).toBe(fits);
  });
});
