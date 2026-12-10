import sharp from 'sharp';

/**
 * Scales a one-byte-per-pixel mask from the model's square side to the photo's size and answers
 * exactly `width * height` bytes. sharp keeps three channels for a one-channel raw input unless
 * one is picked, which made the engine reject every real answer as the wrong size (found by the
 * phase 2e eval).
 */
export async function maskToBytes(
  mask: Uint8Array,
  side: number,
  width: number,
  height: number,
): Promise<Buffer> {
  return sharp(mask, { raw: { width: side, height: side, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .extractChannel(0)
    .raw()
    .toBuffer();
}
