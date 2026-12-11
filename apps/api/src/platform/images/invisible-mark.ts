/**
 * The invisible mark of the photo studio (phase 3g, design section 13): a 32-bit mark number hidden
 * in the brightness of every studio size, so a copy of the file found elsewhere can be traced back
 * to the photo (the admin «Check a photo»). Classic and AI-free: one level of the Haar wavelet
 * transform (DWT), its low band cut into 4 x 4 blocks, and in each block the largest singular value
 * (SVD) quantised to carry one bit. The DCT of the textbook DWT-DCT-SVD scheme is orthonormal and so
 * leaves the singular values unchanged: working on the block itself is the same mark, done without it.
 *
 * The payload is 48 bits, the mark and a CRC-16 of it, repeated over every block (a 240 px thumb has
 * 900 blocks, 18 votes a bit) and read by a vote. It survives the studio's own JPEG, WebP and AVIF
 * encodings and a re-save, not a resize or a crop: those copies are found by the difference hash
 * (phase 3e). The mark is not a secret and proves nothing alone: it is a pointer to the platform's
 * own record of the photo, which is the proof. A pure white 255 cannot be lifted, so the studio draws
 * its background at most 253 while marking (the brightest a mark moves a flat pixel is 2.25).
 */

/** The step a block's largest singular value is quantised to. */
const STEP = 36;
/** Pixels in a block: 4 x 4 in the half-size low band. */
const BLOCK = 8;
const PAYLOAD_BITS = 48;
/** Power-iteration rounds for a 4 x 4 block's top singular vector. */
const ROUNDS = 12;
/** The brightest background channel a marked photo may have (a flat pixel moves up to 2.25). */
export const MARK_MAX_BACKGROUND = 253;
/** The largest mark number (32 bits, unsigned). */
export const MARK_MAX = 0xffff_ffff;
/**
 * A fixed dither for each block (dithered QIM): the quantisation cells of block k are shifted by a
 * pseudo-random fraction of the step, so the many identical flat blocks of an unmarked background
 * vote at random instead of all agreeing on one pattern. Not a secret key.
 */
function dither(index: number): number {
  // Mulberry32 of the block index, as a fraction in [0, 1).
  let t = (index + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Fewer blocks than this cannot carry the payload with enough votes. */
const MIN_BLOCKS = PAYLOAD_BITS * 5;

/** CRC-16/CCITT-FALSE of the mark's four bytes, big-endian. */
export function markCrc(mark: number): number {
  let crc = 0xffff;
  for (let shift = 24; shift >= 0; shift -= 8) {
    crc ^= ((mark >>> shift) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function payloadBits(mark: number): Uint8Array {
  const bits = new Uint8Array(PAYLOAD_BITS);
  for (let i = 0; i < 32; i += 1) bits[i] = (mark >>> (31 - i)) & 1;
  const crc = markCrc(mark);
  for (let i = 0; i < 16; i += 1) bits[32 + i] = (crc >>> (15 - i)) & 1;
  return bits;
}

// Scratch space for one block, reused (the mark runs over tens of thousands of blocks a photo).
const SCRATCH_M = new Float64Array(16);
const SCRATCH_NEXT = new Float64Array(4);
const BLOCK_VALUES = new Float64Array(16);
const TOP_U = new Float64Array(4);
const TOP_V = new Float64Array(4);

/**
 * The top singular value of the 4 x 4 block in {@link BLOCK_VALUES}, by power iteration on BᵀB;
 * its right and left singular vectors are left in {@link TOP_V} and {@link TOP_U}.
 */
function topSingular(): number {
  const block = BLOCK_VALUES;
  const m = SCRATCH_M;
  for (let i = 0; i < 4; i += 1) {
    for (let j = i; j < 4; j += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += block[k * 4 + i]! * block[k * 4 + j]!;
      m[i * 4 + j] = sum;
      m[j * 4 + i] = sum;
    }
  }
  const v = TOP_V;
  const next = SCRATCH_NEXT;
  v.fill(0.5);
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let i = 0; i < 4; i += 1) {
      next[i] =
        m[i * 4]! * v[0]! + m[i * 4 + 1]! * v[1]! + m[i * 4 + 2]! * v[2]! + m[i * 4 + 3]! * v[3]!;
    }
    const norm = Math.sqrt(
      next[0]! * next[0]! + next[1]! * next[1]! + next[2]! * next[2]! + next[3]! * next[3]!,
    );
    if (norm < 1e-12) break;
    for (let i = 0; i < 4; i += 1) v[i] = next[i]! / norm;
  }
  const u = TOP_U;
  for (let i = 0; i < 4; i += 1) {
    u[i] =
      block[i * 4]! * v[0]! +
      block[i * 4 + 1]! * v[1]! +
      block[i * 4 + 2]! * v[2]! +
      block[i * 4 + 3]! * v[3]!;
  }
  const s = Math.sqrt(u[0]! * u[0]! + u[1]! * u[1]! + u[2]! * u[2]! + u[3]! * u[3]!);
  if (s > 1e-12) for (let i = 0; i < 4; i += 1) u[i] = u[i]! / s;
  return s;
}

/** The brightness (luma, BT.601) of each pixel of 8-bit RGB. */
function lumaOf(rgb: Uint8Array, pixels: number): Float64Array {
  const y = new Float64Array(pixels);
  for (let p = 0; p < pixels; p += 1) {
    const i = p * 3;
    y[p] = 0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!;
  }
  return y;
}

/** Loads the 4 x 4 low-band block at block column `bx`, row `by` (Haar LL: the 2 x 2 sum over 2). */
function loadBlock(y: Float64Array, width: number, bx: number, by: number): void {
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const top = (by * BLOCK + r * 2) * width + bx * BLOCK + c * 2;
      const bottom = top + width;
      BLOCK_VALUES[r * 4 + c] = (y[top]! + y[top + 1]! + y[bottom]! + y[bottom + 1]!) / 2;
    }
  }
}

/**
 * Moves the brightness of one pixel by `change`, the same on all three channels. `out` is a clamped
 * view of the same bytes: the store rounds and clamps to 0..255 itself (no Math calls in the
 * innermost loop, which runs millions of times a photo).
 */
function lift(out: Uint8ClampedArray, pixel: number, change: number): void {
  const i = pixel * 3;
  out[i] = out[i]! + change;
  out[i + 1] = out[i + 1]! + change;
  out[i + 2] = out[i + 2]! + change;
}

/** The blocks a picture of this size has, across and down. */
export function markBlocks(width: number, height: number): { across: number; down: number } {
  return { across: Math.floor(width / BLOCK), down: Math.floor(height / BLOCK) };
}

/** Whether a picture of this size is big enough to carry a mark (at least 160 x 96 or so). */
export function canCarryMark(width: number, height: number): boolean {
  const { across, down } = markBlocks(width, height);
  return across * down >= MIN_BLOCKS;
}

/**
 * Hides the mark in 8-bit RGB (3 channels, in place). Each block's top singular value is moved to
 * the middle of the nearest quantisation cell of its bit; the change goes back to the pixels as the
 * same brightness on all three channels (the colour is kept). Returns false, changing nothing, when
 * the picture is too small or the mark is not a 32-bit number.
 */
export function embedMark(rgb: Uint8Array, width: number, height: number, mark: number): boolean {
  if (!Number.isSafeInteger(mark) || mark < 0 || mark > MARK_MAX) return false;
  if (!canCarryMark(width, height) || rgb.length !== width * height * 3) return false;
  const bits = payloadBits(mark);
  const out = new Uint8ClampedArray(rgb.buffer, rgb.byteOffset, rgb.length);
  const y = lumaOf(rgb, width * height);
  const { across, down } = markBlocks(width, height);
  let index = 0;
  for (let by = 0; by < down; by += 1) {
    for (let bx = 0; bx < across; bx += 1) {
      const bit = bits[index % PAYLOAD_BITS]!;
      const offset = (bit === 1 ? 0.75 : 0.25) + dither(index);
      index += 1;
      loadBlock(y, width, bx, by);
      const s = topSingular();
      const target = (Math.round(s / STEP - offset) + offset) * STEP;
      const delta = target - s;
      // ΔLL = delta · u vᵀ; each of the 2 x 2 pixels under an LL entry moves by ΔLL / 2.
      for (let r = 0; r < 4; r += 1) {
        for (let c = 0; c < 4; c += 1) {
          const change = (delta * TOP_U[r]! * TOP_V[c]!) / 2;
          if (change === 0) continue;
          const p = (by * BLOCK + r * 2) * width + bx * BLOCK + c * 2;
          lift(out, p, change);
          lift(out, p + 1, change);
          lift(out, p + width, change);
          lift(out, p + width + 1, change);
        }
      }
    }
  }
  return true;
}

export interface MarkReading {
  /** The mark number, when the bits read back pass their CRC; null otherwise. */
  readonly mark: number | null;
  /**
   * How clearly the votes agree, 0 to 1: the mean over the 48 bits of |votes for − votes against|
   * divided by the votes. A clean marked file reads near 1, an unmarked picture near 0.
   */
  readonly clarity: number;
}

/**
 * Reads the mark back from 8-bit RGB of the same size it was hidden at (no resize, no crop).
 * Every block votes for its bit, weighted by how far its value sits from the cell edge.
 */
export function readMark(rgb: Uint8Array, width: number, height: number): MarkReading {
  if (!canCarryMark(width, height) || rgb.length !== width * height * 3) {
    return { mark: null, clarity: 0 };
  }
  const y = lumaOf(rgb, width * height);
  const { across, down } = markBlocks(width, height);
  const votes = new Float64Array(PAYLOAD_BITS);
  const weight = new Float64Array(PAYLOAD_BITS);
  let index = 0;
  for (let by = 0; by < down; by += 1) {
    for (let bx = 0; bx < across; bx += 1) {
      loadBlock(y, width, bx, by);
      const s = topSingular();
      const shifted = s / STEP - dither(index);
      const fraction = shifted - Math.floor(shifted);
      // +1 at 0.75 (bit 1), −1 at 0.25 (bit 0), 0 at the cell edges 0 and 0.5.
      const vote =
        fraction >= 0.5 ? 1 - 4 * Math.abs(fraction - 0.75) : -(1 - 4 * Math.abs(fraction - 0.25));
      votes[index % PAYLOAD_BITS] = votes[index % PAYLOAD_BITS]! + vote;
      weight[index % PAYLOAD_BITS] = weight[index % PAYLOAD_BITS]! + 1;
      index += 1;
    }
  }
  let clarity = 0;
  let mark = 0;
  let crc = 0;
  for (let i = 0; i < PAYLOAD_BITS; i += 1) {
    clarity += Math.abs(votes[i]!) / Math.max(1, weight[i]!);
    const bit = votes[i]! > 0 ? 1 : 0;
    if (i < 32) mark = (mark * 2 + bit) >>> 0;
    else crc = (crc << 1) | bit;
  }
  return {
    mark: markCrc(mark) === crc ? mark : null,
    clarity: Math.round((clarity / PAYLOAD_BITS) * 1000) / 1000,
  };
}
