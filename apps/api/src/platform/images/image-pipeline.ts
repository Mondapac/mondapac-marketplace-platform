import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import sharp from 'sharp';

/** Why an upload was refused; codes only, never a file name or content. */
export type ImageRefusalCode =
  | 'file.unsupported-type'
  | 'file.too-large'
  | 'file.too-many-pixels'
  | 'file.too-small'
  | 'file.unreadable'
  /** Too many pictures are being processed already: nothing was decoded, try again shortly. */
  | 'file.busy';

/**
 * One output size. `inside` fits the picture in the box without enlarging it; `cover` fills the
 * box and crops the overflow at the centre; `contain` puts the whole picture in the middle of a
 * white box of the same shape. `cover` and `contain` never enlarge either: the box shrinks, in
 * its own proportions, until the upload is big enough to fill it.
 */
export interface RenditionSpec {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fit: 'inside' | 'cover' | 'contain';
}

/** What a caller asks of the pipeline: the largest accepted upload, its least size and the outputs. */
export interface ImagePipelineSpec {
  readonly maxUploadBytes: number;
  /** The longest side of the upload must be at least this (a photo). */
  readonly minLongestSide?: number;
  /** Both of these, after the orientation is applied (a logo, a banner). */
  readonly minWidth?: number;
  readonly minHeight?: number;
  /**
   * The outputs, largest first: the upload is decoded once for the first, and each later one is
   * made from the output before it.
   */
  readonly renditions: readonly RenditionSpec[];
  /**
   * Further formats written from the same pixels of each rendition, after its JPEG. None by
   * default (a logo or a banner stays JPEG only).
   */
  readonly alternateFormats?: readonly AlternateImageFormat[];
  /** JPEG quality of every rendition; 82 when absent. A private master asks for more. */
  readonly jpegQuality?: number;
}

/** A spec that keeps transparency (a logo): see {@link processImage}. */
export interface TransparentImagePipelineSpec extends Omit<ImagePipelineSpec, 'jpegQuality'> {
  readonly transparent: true;
}

/** The formats written besides JPEG. */
export type AlternateImageFormat = 'webp' | 'avif';
export type ImageFormat = 'jpeg' | AlternateImageFormat;

export interface ProcessedImageRendition {
  readonly name: string;
  readonly format: ImageFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/** A rendition of a transparent spec: the first format is PNG, not JPEG. */
export interface ProcessedTransparentRendition {
  readonly name: string;
  readonly format: 'png' | AlternateImageFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

const MAX_SIDE = 12000;
const MAX_PIXELS = 24_000_000;
/** Decodes that may run at once in this process (Hassan M1). */
const MAX_CONCURRENT = 2;
/** Uploads that may wait for a decode slot; one more is refused before it is decoded (Hassan H2). */
const MAX_WAITING = 8;
/** The wait the callers announce with a busy refusal, in seconds. */
export const IMAGE_BUSY_RETRY_SECONDS = 2;
const ALLOWED = new Set(['jpeg', 'png', 'webp']);
const JPEG_QUALITY = 82;
const WEBP_QUALITY = 80;
/** AVIF holds the same look at a lower number; effort 2: measured on a 3000x2000 photo, effort 4 took 17 s for the large size and effort 2 1.5 s, at a similar size. */
const AVIF_QUALITY = 55;
const AVIF_EFFORT = 2;
const WHITE = '#ffffff';

sharp.concurrency(1);
sharp.cache(false);

/** JPEG, PNG or WebP signature: other formats never reach the decoder (Hassan L1). */
function hasAllowedSignature(bytes: Buffer): boolean {
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp =
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return jpeg || png || webp;
}

let running = 0;
const waiting: (() => void)[] = [];

/** True when every slot is taken and the waiting queue is full: the next upload is refused. */
function isSaturated(): boolean {
  return running >= MAX_CONCURRENT && waiting.length >= MAX_WAITING;
}

async function withSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

function encode(
  image: sharp.Sharp,
  format: ImageFormat | 'png',
  jpegQuality = JPEG_QUALITY,
): sharp.Sharp {
  if (format === 'png') return image.png({ compressionLevel: 9, effort: 7 });
  if (format === 'webp') return image.webp({ quality: WEBP_QUALITY });
  if (format === 'avif') return image.avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT });
  return image.jpeg({ quality: jpegQuality });
}

const scaled = (side: number, factor: number): number => Math.max(1, Math.round(side * factor));

/** The box a `cover` or `contain` output really has for a source of this size (never enlarging). */
function boxFor(spec: RenditionSpec, width: number, height: number): { w: number; h: number } {
  if (spec.fit === 'cover') {
    const factor = Math.min(1, width / spec.width, height / spec.height);
    return { w: scaled(spec.width, factor), h: scaled(spec.height, factor) };
  }
  const factor = Math.min(1, Math.max(width / spec.width, height / spec.height));
  return { w: scaled(spec.width, factor), h: scaled(spec.height, factor) };
}

/**
 * The shared core of the image uploads (catalog photos, store logos and banners). The type comes
 * from the decoded content (the upload's name and declared type are never read). Decoding is
 * bounded by `limitInputPixels`, a damaged file fails (`failOn: 'error'`), an animated or
 * multi-page file is refused, orientation is applied, and each rendition is a fresh JPEG: sharp
 * writes no metadata unless asked, so EXIF, GPS, ICC profiles and embedded thumbnails of the upload
 * are gone. Transparent pixels are flattened onto white. At most {@link MAX_CONCURRENT} decodes
 * run and {@link MAX_WAITING} wait for a slot; past that the upload is refused as `file.busy`
 * before any decoding (a flood of uploads cannot queue unbounded buffers).
 *
 * With `transparent: true` (a logo) nothing is flattened onto white: the first format of each
 * rendition is PNG instead of JPEG and WebP and AVIF keep the alpha channel too.
 */
export function processImage(
  bytes: Buffer,
  spec: TransparentImagePipelineSpec,
): Promise<Result<readonly ProcessedTransparentRendition[], { readonly code: ImageRefusalCode }>>;
export function processImage(
  bytes: Buffer,
  spec: ImagePipelineSpec,
): Promise<Result<readonly ProcessedImageRendition[], { readonly code: ImageRefusalCode }>>;
export function processImage(
  bytes: Buffer,
  spec: ImagePipelineSpec | TransparentImagePipelineSpec,
): Promise<
  Result<
    readonly (ProcessedImageRendition | ProcessedTransparentRendition)[],
    { readonly code: ImageRefusalCode }
  >
> {
  if (bytes.length === 0) return Promise.resolve(err({ code: 'file.unreadable' }));
  if (bytes.length > spec.maxUploadBytes) return Promise.resolve(err({ code: 'file.too-large' }));
  if (!hasAllowedSignature(bytes)) return Promise.resolve(err({ code: 'file.unsupported-type' }));
  if (isSaturated()) return Promise.resolve(err({ code: 'file.busy' }));
  return withSlot(() => decode(bytes, spec));
}

async function decode(
  bytes: Buffer,
  spec: ImagePipelineSpec | TransparentImagePipelineSpec,
): Promise<
  Result<
    readonly (ProcessedImageRendition | ProcessedTransparentRendition)[],
    { readonly code: ImageRefusalCode }
  >
> {
  try {
    const open = () =>
      sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error', animated: false });
    const meta = await open().metadata();
    if (meta.format === undefined || !ALLOWED.has(meta.format)) {
      return err({ code: 'file.unsupported-type' });
    }
    if ((meta.pages ?? 1) > 1) return err({ code: 'file.unsupported-type' });
    const rawWidth = meta.width ?? 0;
    const rawHeight = meta.height ?? 0;
    if (rawWidth < 1 || rawHeight < 1) return err({ code: 'file.unreadable' });
    if (rawWidth > MAX_SIDE || rawHeight > MAX_SIDE || rawWidth * rawHeight > MAX_PIXELS) {
      return err({ code: 'file.too-many-pixels' });
    }
    // Orientations 5 to 8 turn the picture a quarter: the shown width is the stored height.
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? rawHeight : rawWidth;
    const height = turned ? rawWidth : rawHeight;
    if (
      (spec.minLongestSide !== undefined && Math.max(width, height) < spec.minLongestSide) ||
      (spec.minWidth !== undefined && width < spec.minWidth) ||
      (spec.minHeight !== undefined && height < spec.minHeight)
    ) {
      return err({ code: 'file.too-small' });
    }

    const transparent = 'transparent' in spec;
    const first = transparent ? ('png' as const) : ('jpeg' as const);
    const renditions: (ProcessedImageRendition | ProcessedTransparentRendition)[] = [];
    // The upload is decoded once, for the first rendition; the later ones come from the output
    // before them.
    let source: { readonly bytes: Buffer; readonly width: number; readonly height: number } | null =
      null;
    for (const rendition of spec.renditions) {
      const from = source ?? { bytes, width, height };
      const pipeline: sharp.Sharp = source === null ? open().rotate() : sharp(source.bytes);
      let resized: sharp.Sharp;
      if (rendition.fit === 'inside') {
        resized = pipeline.resize({
          width: rendition.width,
          height: rendition.height,
          fit: 'inside',
          withoutEnlargement: true,
        });
      } else {
        const box = boxFor(rendition, from.width, from.height);
        resized = pipeline.resize({
          width: box.w,
          height: box.h,
          fit: rendition.fit,
          position: 'centre',
          background: WHITE,
        });
      }
      const flat = transparent ? resized : resized.flatten({ background: WHITE });
      // The alternates are cloned before the JPEG is written, so every format comes from the same
      // pixels and the later renditions still come from the JPEG, as before.
      const alternates = (spec.alternateFormats ?? []).map((format) => ({
        format,
        pipeline: flat.clone(),
      }));
      const jpegQuality = 'jpegQuality' in spec ? spec.jpegQuality : undefined;
      const { data, info } = await encode(flat, first, jpegQuality).toBuffer({
        resolveWithObject: true,
      });
      renditions.push({
        name: rendition.name,
        format: first as 'jpeg',
        bytes: data,
        width: info.width,
        height: info.height,
      });
      for (const { format, pipeline: alternate } of alternates) {
        const written = await encode(alternate, format).toBuffer({ resolveWithObject: true });
        renditions.push({
          name: rendition.name,
          format,
          bytes: written.data,
          width: written.info.width,
          height: written.info.height,
        });
      }
      source = { bytes: data, width: info.width, height: info.height };
    }
    return ok(renditions);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit|exceeds/i.test(message)) return err({ code: 'file.too-many-pixels' });
    if (/unsupported image format/i.test(message)) return err({ code: 'file.unsupported-type' });
    return err({ code: 'file.unreadable' });
  }
}

/**
 * Writes the given formats from an image this server already wrote (a stored JPEG rendition), at
 * the same size: the reprocess of photos that were uploaded before WebP and AVIF existed. Takes
 * a decode slot like an upload, and refuses with `file.busy` when none is free.
 */
export function deriveFormats(
  stored: Buffer,
  formats: readonly AlternateImageFormat[],
): Promise<
  Result<
    readonly {
      readonly format: AlternateImageFormat;
      readonly bytes: Buffer;
      readonly width: number;
      readonly height: number;
    }[],
    { readonly code: ImageRefusalCode }
  >
> {
  if (isSaturated()) return Promise.resolve(err({ code: 'file.busy' }));
  return withSlot(async () => {
    try {
      const out = [];
      for (const format of formats) {
        const { data, info } = await encode(
          sharp(stored, { limitInputPixels: MAX_PIXELS, failOn: 'error', animated: false }),
          format,
        ).toBuffer({ resolveWithObject: true });
        out.push({ format, bytes: data, width: info.width, height: info.height });
      }
      return ok(out);
    } catch {
      return err({ code: 'file.unreadable' as const });
    }
  });
}

// ---------------------------------------------------------------------------------------------
// The site icon (SEO tab): one square upload becomes the favicon and the app icons.

/** The refusals of a site icon: those of any picture, and a picture that is not square. */
export type IconRefusalCode = ImageRefusalCode | 'file.not-square';

/** One file of a site icon: a PNG or the packed `favicon.ico`. */
export interface ProcessedIconFile {
  readonly name: IconFileName;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

export const ICON_FILE_NAMES = [
  'favicon-ico',
  'icon-48',
  'icon-96',
  'apple-180',
  'icon-192',
  'icon-512',
  'maskable-512',
] as const;
export type IconFileName = (typeof ICON_FILE_NAMES)[number];

export interface IconPipelineSpec {
  readonly maxUploadBytes: number;
  /** Both sides of the upload, after the orientation is applied. */
  readonly minSide: number;
}

/** The share of the side that the picture may be off square, as a fraction. */
const SQUARE_TOLERANCE = 0.02;
/** The mark of a maskable icon stays inside the middle 80 per cent (10 per cent safe area each side). */
const MASKABLE_CONTENT = 0.8;
const ICO_SIZES = [16, 32, 48] as const;

/** An ICO file holding PNG images (every browser reads this form). */
export function packIco(
  images: readonly { readonly size: number; readonly png: Buffer }[],
): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const at = 6 + 16 * index;
    header.writeUInt8(image.size >= 256 ? 0 : image.size, at);
    header.writeUInt8(image.size >= 256 ? 0 : image.size, at + 1);
    header.writeUInt8(0, at + 2);
    header.writeUInt8(0, at + 3);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

/**
 * Makes the site icon files from one square picture: `favicon.ico` (16, 32 and 48), PNG 48, 96,
 * 192 and 512, the Apple touch icon (180, flattened onto white) and a maskable 512 (the mark scaled
 * into the middle 80 per cent on white). Same guarantees as {@link processImage}: type by content,
 * bounded decode, no animation, orientation applied, every metadata block dropped, and the same
 * decode slots (`file.busy` when none is free).
 */
export function processSiteIcon(
  bytes: Buffer,
  spec: IconPipelineSpec,
): Promise<Result<readonly ProcessedIconFile[], { readonly code: IconRefusalCode }>> {
  if (bytes.length === 0) return Promise.resolve(err({ code: 'file.unreadable' }));
  if (bytes.length > spec.maxUploadBytes) return Promise.resolve(err({ code: 'file.too-large' }));
  if (!hasAllowedSignature(bytes)) return Promise.resolve(err({ code: 'file.unsupported-type' }));
  if (isSaturated()) return Promise.resolve(err({ code: 'file.busy' }));
  return withSlot(() => decodeIcon(bytes, spec));
}

async function decodeIcon(
  bytes: Buffer,
  spec: IconPipelineSpec,
): Promise<Result<readonly ProcessedIconFile[], { readonly code: IconRefusalCode }>> {
  try {
    const open = () =>
      sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error', animated: false });
    const meta = await open().metadata();
    if (meta.format === undefined || !ALLOWED.has(meta.format)) {
      return err({ code: 'file.unsupported-type' });
    }
    if ((meta.pages ?? 1) > 1) return err({ code: 'file.unsupported-type' });
    const rawWidth = meta.width ?? 0;
    const rawHeight = meta.height ?? 0;
    if (rawWidth < 1 || rawHeight < 1) return err({ code: 'file.unreadable' });
    if (rawWidth > MAX_SIDE || rawHeight > MAX_SIDE || rawWidth * rawHeight > MAX_PIXELS) {
      return err({ code: 'file.too-many-pixels' });
    }
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? rawHeight : rawWidth;
    const height = turned ? rawWidth : rawHeight;
    if (width < spec.minSide || height < spec.minSide) return err({ code: 'file.too-small' });
    if (Math.abs(width - height) > Math.max(width, height) * SQUARE_TOLERANCE) {
      return err({ code: 'file.not-square' });
    }
    const png = (image: sharp.Sharp) =>
      image.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
    // The master keeps transparency; the touch and maskable icons are flattened onto white.
    const master = await png(
      open().rotate().resize(512, 512, { fit: 'cover', position: 'centre' }),
    );
    const fromMaster = () => sharp(master.data);
    const side = async (size: number) =>
      (await png(fromMaster().resize(size, size, { fit: 'cover' }))).data;
    const files: ProcessedIconFile[] = [];
    const add = (name: IconFileName, data: Buffer, size: number) =>
      files.push({ name, bytes: data, width: size, height: size });
    const ico = await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await side(size) })));
    files.push({ name: 'favicon-ico', bytes: packIco(ico), width: 48, height: 48 });
    add('icon-48', ico[2]!.png, 48);
    add('icon-96', await side(96), 96);
    const apple = await png(
      fromMaster().resize(180, 180, { fit: 'cover' }).flatten({ background: WHITE }),
    );
    add('apple-180', apple.data, 180);
    add('icon-192', await side(192), 192);
    add('icon-512', master.data, 512);
    const inner = Math.round(512 * MASKABLE_CONTENT);
    const margin = Math.round((512 - inner) / 2);
    const mark = await fromMaster()
      .resize(inner, inner, { fit: 'cover' })
      .flatten({ background: WHITE })
      .png()
      .toBuffer();
    const maskable = await png(
      sharp(mark).extend({
        top: margin,
        bottom: 512 - inner - margin,
        left: margin,
        right: 512 - inner - margin,
        background: WHITE,
      }),
    );
    add('maskable-512', maskable.data, 512);
    return ok(files);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit|exceeds/i.test(message)) return err({ code: 'file.too-many-pixels' });
    if (/unsupported image format/i.test(message)) return err({ code: 'file.unsupported-type' });
    return err({ code: 'file.unreadable' });
  }
}
