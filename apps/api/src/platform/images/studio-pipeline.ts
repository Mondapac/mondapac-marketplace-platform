import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import sharp from 'sharp';
import type { CutoutEngine, CutoutMask } from './cutout-engine';
import { MARK_MAX_BACKGROUND, embedMark } from './invisible-mark';

/** The sizes of the studio version, longest side of a square, in pixels. */
export const STUDIO_SIZES = [
  { name: 'large', side: 1600 },
  { name: 'medium', side: 800 },
  { name: 'card', side: 480 },
  { name: 'thumb', side: 240 },
] as const;
/**
 * The zoom size (photo studio 3f): the product page's enlarged view, up to 2048 px on a side. Made
 * only when the photo has more detail than `large` shows (a master larger than large's product box);
 * its square is then just big enough to hold the photo at the settings' fill, so it never enlarges
 * the photo. A photo without it is shown enlarged from `large` (the public route falls back).
 */
export const ZOOM_SIDE = 2048;
/**
 * The link preview size (photo studio 3f, Open Graph): 1200 x 630, the photo centred at the fill on
 * the background, JPEG only (what every link preview reads). Made for every photo; no brand bar or
 * mark on it (a visible Mondapac mark waits for the seller-terms clause, design section 13).
 */
export const OPEN_GRAPH = { width: 1200, height: 630 } as const;
export type StudioSizeName = (typeof STUDIO_SIZES)[number]['name'] | 'zoom' | 'og';
export type StudioFormat = 'jpeg' | 'webp' | 'avif';

/** What the Market's settings say (the settings version the job was queued with). */
export interface StudioParams {
  /** `#RRGGBB`. */
  readonly backgroundHex: string;
  /** How much of the square the photo fills, 50 to 100. */
  readonly fillPercent: number;
  /** 0 = no retouch, 100 = the full (still capped) correction. */
  readonly retouchStrength: number;
  /**
   * The photo's invisible mark number (phase 3g), hidden in every size; null or absent = no mark.
   * While marking, the background is drawn at most 253 a channel (a pure 255 cannot carry it).
   */
  readonly mark?: number | null;
}

export interface StudioStep {
  readonly step: string;
  readonly outcome: string;
  readonly ms: number;
}

export interface StudioRendition {
  readonly size: StudioSizeName;
  readonly format: StudioFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

export interface StudioResult {
  readonly renditions: readonly StudioRendition[];
  readonly steps: readonly StudioStep[];
}

/** The working size: the zoom size, so zoom keeps the master's detail (the cutout model reads 1024). */
const WORK_SIDE = ZOOM_SIDE;
/** A master is at most 4096 px on a side (17 MP); anything larger is refused before decoding. */
const MAX_MASTER_PIXELS = 4096 * 4096;
const FORMATS: readonly StudioFormat[] = ['jpeg', 'webp', 'avif'];
/** A white balance gain never moves a channel by more than this factor either way (ACL honesty). */
const MAX_WB_GAIN = 1.15;
/** The tone curve never moves a pixel's brightness by more than this factor either way. */
const MAX_TONE_GAIN = 1.35;
const BORDER_FRACTION = 0.04;

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/**
 * Retouch is correction only (design section 3, step 4; ACL): a white balance read from the
 * neutral background at the border, and a limited exposure and contrast curve applied to the
 * brightness only (each pixel is scaled as a whole, so its saturation is never raised). Shape, size
 * and the colour of the product itself are never changed. `strength` 0 to 100 scales how far each
 * correction goes. Works on 8-bit RGB (3 channels) in place and returns what it did.
 */
export function retouchRgb(
  pixels: Uint8Array,
  width: number,
  height: number,
  strength: number,
): readonly { readonly step: string; readonly outcome: string }[] {
  const log: { step: string; outcome: string }[] = [];
  const amount = clamp(strength, 0, 100) / 100;
  if (amount === 0) return [{ step: 'retouch', outcome: 'skipped:strength-0' }];

  // White balance from the border ring, only when it looks like a neutral, bright background.
  const ring = Math.max(1, Math.floor(Math.min(width, height) * BORDER_FRACTION));
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let count = 0;
  const addPixel = (x: number, y: number): void => {
    const i = (y * width + x) * 3;
    sr += pixels[i]!;
    sg += pixels[i + 1]!;
    sb += pixels[i + 2]!;
    count += 1;
  };
  for (let y = 0; y < height; y += 1) {
    if (y < ring || y >= height - ring) {
      for (let x = 0; x < width; x += 1) addPixel(x, y);
    } else {
      for (let x = 0; x < ring; x += 1) addPixel(x, y);
      for (let x = width - ring; x < width; x += 1) addPixel(x, y);
    }
  }
  const mean = count === 0 ? [0, 0, 0] : [sr / count, sg / count, sb / count];
  const [mr, mg, mb] = mean as [number, number, number];
  const high = Math.max(mr, mg, mb);
  const low = Math.min(mr, mg, mb);
  const saturation = high === 0 ? 1 : (high - low) / high;
  let gains: [number, number, number] = [1, 1, 1];
  if (luma(mr, mg, mb) >= 150 && saturation > 0.01 && saturation <= 0.25) {
    const grey = luma(mr, mg, mb);
    gains = [mr, mg, mb].map((channel) =>
      clamp(1 + (grey / Math.max(channel, 1) - 1) * amount, 1 / MAX_WB_GAIN, MAX_WB_GAIN),
    ) as [number, number, number];
    log.push({
      step: 'white-balance',
      outcome: `applied:${gains.map((gain) => gain.toFixed(3)).join('/')}`,
    });
  } else {
    log.push({
      step: 'white-balance',
      outcome:
        saturation > 0.25 ? 'skipped:background-not-neutral' : 'skipped:background-not-found',
    });
  }

  // Apply the gains, then build the histogram of brightness for the tone curve.
  const histogram = new Uint32Array(256);
  const total = width * height;
  for (let p = 0; p < total; p += 1) {
    const i = p * 3;
    const r = Math.min(255, pixels[i]! * gains[0]);
    const g = Math.min(255, pixels[i + 1]! * gains[1]);
    const b = Math.min(255, pixels[i + 2]! * gains[2]);
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    histogram[Math.round(luma(r, g, b))]! += 1;
  }
  const percentile = (fraction: number): number => {
    let seen = 0;
    for (let level = 0; level < 256; level += 1) {
      seen += histogram[level]!;
      if (seen >= total * fraction) return level;
    }
    return 255;
  };
  const p1 = percentile(0.01);
  const p99 = percentile(0.99);
  const average = (() => {
    let sum = 0;
    for (let level = 0; level < 256; level += 1) sum += level * histogram[level]!;
    return sum / total;
  })();

  // Tone: stretch the 1st to 99th percentile toward 8..247, then bring a dark or bright mean
  // toward 128 with a gamma of at most 1.3; both scaled by the strength.
  const lowTarget = 8 * amount + p1 * (1 - amount);
  const highTarget = 247 * amount + p99 * (1 - amount);
  const span = Math.max(p99 - p1, 24);
  const gammaWanted = clamp(Math.log(0.5) / Math.log(clamp(average, 20, 235) / 255), 0.77, 1.3);
  const gamma = 1 + (gammaWanted - 1) * amount;
  const curve = new Float32Array(256);
  for (let level = 0; level < 256; level += 1) {
    const stretched = clamp((level - p1) / span, 0, 1.2) * (highTarget - lowTarget) + lowTarget;
    const normal = clamp(stretched, 0, 255) / 255;
    curve[level] = Math.pow(normal, 1 / gamma) * 255;
  }
  let changed = 0;
  for (let p = 0; p < total; p += 1) {
    const i = p * 3;
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const y = luma(r, g, b);
    if (y < 1) continue;
    const factor = clamp(curve[Math.round(y)]! / y, 1 / MAX_TONE_GAIN, MAX_TONE_GAIN);
    if (Math.abs(factor - 1) > 0.01) changed += 1;
    pixels[i] = Math.min(255, r * factor);
    pixels[i + 1] = Math.min(255, g * factor);
    pixels[i + 2] = Math.min(255, b * factor);
  }
  log.push({
    step: 'tone',
    outcome: `applied:gamma=${gamma.toFixed(2)};range=${p1}-${p99};changed=${Math.round((changed / total) * 100)}%`,
  });
  return log;
}

/** A mask is believed only when the product fills a plausible part of the picture. */
const MASK_MIN_FRACTION = 0.03;
const MASK_MAX_FRACTION = 0.95;
/** The contact shadow: how dark it is at its core, how far it falls, and how soft it is. */
const SHADOW_OPACITY = 0.22;
const SHADOW_BLUR_FRACTION = 0.02;
const SHADOW_DROP_FRACTION = 0.015;

/** The share of the picture the mask calls product (pixels above the half-way level). */
export function maskCoverage(mask: CutoutMask): number {
  let covered = 0;
  for (let i = 0; i < mask.data.length; i += 1) if (mask.data[i]! >= 128) covered += 1;
  return mask.data.length === 0 ? 0 : covered / mask.data.length;
}

/** The box around the mask's product pixels, padded for the shadow, inside the picture. */
export function maskBox(mask: CutoutMask): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const { width, height, data } = mask;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[y * width + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { left: 0, top: 0, width, height };
  const padX = Math.round(width * 0.04);
  const padTop = Math.round(height * 0.02);
  const padBottom = Math.round(height * 0.06);
  const left = Math.max(0, minX - padX);
  const top = Math.max(0, minY - padTop);
  const right = Math.min(width, maxX + 1 + padX);
  const bottom = Math.min(height, maxY + 1 + padBottom);
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Puts the product (cut out with the mask, edge softened by one pixel) on the background colour
 * with a soft contact shadow made from the same mask. Returns a PNG of the working size, ready for
 * the layout step. The background is drawn at the given colour; the shadow only darkens it.
 *
 * Each mask (soft cut-out, shadow) is reduced to one channel before it is joined as an alpha
 * channel: sharp writes a one-channel raw input back out as three channels, and the alpha was
 * read from the wrong bytes (striped, faded products; found by the phase 2e eval).
 */
async function composeCutout(
  rgb: Uint8Array,
  mask: CutoutMask,
  background: { r: number; g: number; b: number },
): Promise<Buffer> {
  const { width, height } = mask;
  const softMask = await sharp(Buffer.from(mask.data), { raw: { width, height, channels: 1 } })
    .blur(1)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const product = await sharp(Buffer.from(rgb), { raw: { width, height, channels: 3 } })
    .joinChannel(softMask, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  const blur = Math.max(1, Math.round(Math.min(width, height) * SHADOW_BLUR_FRACTION));
  const drop = Math.round(height * SHADOW_DROP_FRACTION);
  // The shadow: the mask blurred, scaled to the opacity, as the alpha of a black layer.
  const shadowAlpha = await sharp(Buffer.from(mask.data), {
    raw: { width, height, channels: 1 },
  })
    .blur(blur)
    .linear(SHADOW_OPACITY, 0)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const shadow = await sharp({
    create: { width, height, channels: 3, background: { r: 0, g: 0, b: 0 } },
  })
    .joinChannel(shadowAlpha, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([
      { input: shadow, left: 0, top: drop },
      { input: product, left: 0, top: 0 },
    ])
    .png({ compressionLevel: 0 })
    .toBuffer();
}

const parseHex = (hex: string): { r: number; g: number; b: number } => ({
  r: parseInt(hex.slice(1, 3), 16),
  g: parseInt(hex.slice(3, 5), 16),
  b: parseInt(hex.slice(5, 7), 16),
});

/**
 * The studio version of a photo without the cutout (phase 1b): decode the private master, retouch
 * it, and put it in the middle of a square of the background colour at the settings' fill, in the
 * four sizes and three formats. Cutout and shadow are recorded as skipped (they come with the
 * engine in phase 2); the photo keeps its own background. The input is the server's own re-encoded
 * master, never the upload. A photo with more detail than `large` also gets the `zoom` size, and every
 * photo gets the 1200 x 630 `og` link preview in JPEG (3f). With a mark number (3g), every size and
 * the link preview carry the invisible mark, embedded once per size before its three encodings.
 */
export async function runStudio(
  master: Buffer,
  params: StudioParams,
  cutoutEngine: CutoutEngine | null = null,
  signal?: AbortSignal,
  /** Why there is no engine, for the step log (`skipped:<reason>`); phase 2c-1 names the gate. */
  noCutoutReason = 'engine-off',
): Promise<Result<StudioResult, { readonly code: 'studio.unreadable' }>> {
  const steps: StudioStep[] = [];
  const timed = async <T>(step: string, work: () => Promise<{ value: T; outcome: string }>) => {
    const started = performance.now();
    const { value, outcome } = await work();
    steps.push({ step, outcome, ms: Math.round(performance.now() - started) });
    return value;
  };
  try {
    let working = await timed('decode', async () => {
      const { data, info } = await sharp(master, {
        failOn: 'error',
        animated: false,
        limitInputPixels: MAX_MASTER_PIXELS,
      })
        .resize({ width: WORK_SIDE, height: WORK_SIDE, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return { value: { data, width: info.width, height: info.height }, outcome: 'ok' };
    });
    await timed('retouch', () => {
      const entries = retouchRgb(
        working.data,
        working.width,
        working.height,
        params.retouchStrength,
      );
      return Promise.resolve({
        value: undefined,
        outcome: entries.map((entry) => `${entry.step}=${entry.outcome}`).join(' '),
      });
    });
    const mark = params.mark ?? null;
    const drawn = parseHex(params.backgroundHex);
    const background =
      mark === null
        ? drawn
        : {
            r: Math.min(drawn.r, MARK_MAX_BACKGROUND),
            g: Math.min(drawn.g, MARK_MAX_BACKGROUND),
            b: Math.min(drawn.b, MARK_MAX_BACKGROUND),
          };
    // Cutout (phase 2): only with an engine. Any failure, or a mask that does not look like one
    // product, leaves the photo on its own background (the white frame still applies).
    let mask: CutoutMask | null = null;
    if (cutoutEngine === null) {
      steps.push({ step: 'cutout', outcome: `skipped:${noCutoutReason}`, ms: 0 });
    } else {
      mask = await timed('cutout', async () => {
        // Whatever an engine does wrong (throws, rejects, answers a wrong shape) only skips the step.
        const answer = await (async () =>
          cutoutEngine.cutout(working.data, working.width, working.height, signal))().catch(
          () => null,
        );
        if (answer === null || typeof answer !== 'object') {
          return { value: null, outcome: 'skipped:engine-error' };
        }
        if (!answer.ok) {
          return {
            value: null,
            outcome: `skipped:${String(answer.error?.code ?? 'engine-error')}`,
          };
        }
        const found = answer.value;
        if (
          !(found?.data instanceof Uint8Array) ||
          found.width !== working.width ||
          found.height !== working.height ||
          found.data.length !== working.width * working.height
        ) {
          return { value: null, outcome: 'skipped:mask-size' };
        }
        const coverage = maskCoverage(found);
        if (coverage < MASK_MIN_FRACTION || coverage > MASK_MAX_FRACTION) {
          return {
            value: null,
            outcome: `skipped:mask-implausible:${Math.round(coverage * 100)}%`,
          };
        }
        return {
          value: found,
          outcome: `ok:${cutoutEngine.name}@${cutoutEngine.version};coverage=${Math.round(coverage * 100)}%`,
        };
      });
    }
    if (mask !== null) {
      const cut = mask;
      working = await timed('shadow', async () => {
        const png = await composeCutout(working.data, cut, background);
        // Crop to the product's box (with room for the shadow) so the layout centres and sizes
        // the product itself, not the empty space the photo had around it.
        const box = maskBox(cut);
        const { data, info } = await sharp(png)
          .extract(box)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return {
          value: { data, width: info.width, height: info.height },
          outcome: `ok:contact-shadow;box=${box.width}x${box.height}`,
        };
      });
    } else {
      steps.push({ step: 'shadow', outcome: 'skipped:no-mask', ms: 0 });
    }

    const renditions: StudioRendition[] = [];
    let marked = 0;
    /**
     * The composed canvas as raw pixels with the mark hidden in them (phase 3g), ready to encode in
     * each format; without a mark, the canvas as it is.
     */
    const markedCanvas = async (canvas: sharp.Sharp): Promise<sharp.Sharp> => {
      if (mark === null) return canvas;
      // The composite answers with an alpha channel; the canvas is opaque, so it is dropped.
      const { data, info } = await canvas.removeAlpha().raw().toBuffer({ resolveWithObject: true });
      if (info.channels !== 3) return canvas;
      if (embedMark(data, info.width, info.height, mark)) marked += 1;
      return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
    };
    await timed('layout', async () => {
      const retouched = await sharp(working.data, {
        raw: { width: working.width, height: working.height, channels: 3 },
      })
        .png({ compressionLevel: 0 })
        .toBuffer();
      const largeBox = Math.floor((STUDIO_SIZES[0].side * params.fillPercent) / 100);
      const longest = Math.max(working.width, working.height);
      // Zoom only when the photo has more pixels than large's box holds; the square fits the photo.
      const zoom =
        longest > largeBox
          ? [
              {
                name: 'zoom' as const,
                side: Math.min(
                  ZOOM_SIDE,
                  Math.max(
                    STUDIO_SIZES[0].side + 1,
                    Math.ceil((longest * 100) / params.fillPercent),
                  ),
                ),
              },
            ]
          : [];
      for (const { name, side } of [...zoom, ...STUDIO_SIZES]) {
        const box = Math.floor((side * params.fillPercent) / 100);
        const content = await sharp(retouched)
          .resize({ width: box, height: box, fit: 'inside', withoutEnlargement: true })
          .sharpen({ sigma: 0.5 + (0.5 * params.retouchStrength) / 100 })
          .toBuffer();
        const canvas = await markedCanvas(
          sharp({
            create: { width: side, height: side, channels: 3, background },
          }).composite([{ input: content, gravity: 'centre' }]),
        );
        for (const format of FORMATS) {
          const pipeline = canvas.clone();
          const encoded =
            format === 'webp'
              ? pipeline.webp({ quality: 80 })
              : format === 'avif'
                ? pipeline.avif({ quality: 55, effort: 2 })
                : pipeline.jpeg({ quality: 82 });
          const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
          renditions.push({
            size: name,
            format,
            bytes: data,
            width: info.width,
            height: info.height,
          });
        }
      }
      // The link preview: a wide canvas, the photo fitted in the fill's share of it.
      const preview = await sharp(retouched)
        .resize({
          width: Math.floor((OPEN_GRAPH.width * params.fillPercent) / 100),
          height: Math.floor((OPEN_GRAPH.height * params.fillPercent) / 100),
          fit: 'inside',
          withoutEnlargement: true,
        })
        .sharpen({ sigma: 0.5 + (0.5 * params.retouchStrength) / 100 })
        .toBuffer();
      const og = await (
        await markedCanvas(
          sharp({
            create: { width: OPEN_GRAPH.width, height: OPEN_GRAPH.height, channels: 3, background },
          }).composite([{ input: preview, gravity: 'centre' }]),
        )
      )
        .jpeg({ quality: 82 })
        .toBuffer({ resolveWithObject: true });
      renditions.push({
        size: 'og',
        format: 'jpeg',
        bytes: og.data,
        width: og.info.width,
        height: og.info.height,
      });
      return { value: undefined, outcome: `ok:${renditions.length}-files` };
    });
    steps.push({
      step: 'mark',
      outcome: mark === null ? 'skipped:off' : `ok:invisible;sizes=${marked}`,
      ms: 0,
    });
    return ok({ renditions, steps });
  } catch {
    return err({ code: 'studio.unreadable' });
  }
}
