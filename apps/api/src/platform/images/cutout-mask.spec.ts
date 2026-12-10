import { maskToBytes } from './cutout-mask';

describe('maskToBytes', () => {
  it('answers exactly one byte per pixel of the photo', async () => {
    const side = 16;
    const mask = new Uint8Array(side * side).fill(255);
    const bytes = await maskToBytes(mask, side, 40, 30);
    expect(bytes.length).toBe(40 * 30);
  });

  it('keeps the foreground and the background apart after scaling', async () => {
    const side = 8;
    const mask = new Uint8Array(side * side);
    for (let y = 0; y < side; y += 1) for (let x = 4; x < side; x += 1) mask[y * side + x] = 255;
    const bytes = await maskToBytes(mask, side, 32, 32);
    expect(bytes[16 * 32 + 2]).toBeLessThan(20);
    expect(bytes[16 * 32 + 30]).toBeGreaterThan(235);
  });
});
