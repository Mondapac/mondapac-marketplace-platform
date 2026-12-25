import { gstFitsLines, gstRangeOf, type InvoiceLineGst } from './courier-invoice';

const lines = (known: bigint, charges: bigint, credits = 0n): InvoiceLineGst => ({
  knownMinor: known,
  unknownCount: 1,
  unknownChargesMinor: charges,
  unknownCreditsMinor: credits,
});

describe('the GST of a whole invoice', () => {
  it.each([
    [0n, lines(0n, 1100n), true],
    [100n, lines(0n, 1100n), true],
    [1099n, lines(0n, 1100n), true],
    [1100n, lines(0n, 1100n), false],
    [-1n, lines(0n, 1100n), false],
    // Never below what other lines state already.
    [50n, lines(50n, 1100n), true],
    [49n, lines(50n, 1100n), false],
    [0n, lines(50n, 1100n), false],
    [1149n, lines(50n, 1100n), true],
    // A credit without GST beside a charge: more GST than the total of 50.
    [100n, lines(0n, 1100n, -1050n), true],
    [-100n, lines(0n, 0n, -1100n), true],
    [-1100n, lines(0n, 0n, -1100n), false],
    [100n, lines(0n, 0n, -1100n), false],
  ])('%s fits %j: %s', (gst, of, fits) => {
    expect(gstFitsLines(gst, of)).toBe(fits);
  });

  it('tells its range', () => {
    expect(gstRangeOf(lines(50n, 1100n, -200n))).toEqual({ fromMinor: -150n, toMinor: 1150n });
  });
});
