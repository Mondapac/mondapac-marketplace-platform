import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

// The checks of a picture or PDF a seller gives for reading (seller assistant phase 4). Pure
// functions of the bytes: the type is found from the bytes and never from a name or a declared
// type, the size and the page count are bounded, and a PDF that can run or carry things (script,
// launch action, embedded file, password) is refused. The file is then sent to the model as data
// (R9); nothing here opens or renders it.

/** The file types the reader takes (the same names the model gateway's file block uses). */
export type SellerFileType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** The version of the reader's instructions (a change is a new evaluation, ADR-0019 decision 9). */
export const SELLER_READ_FILE_PROMPT_VERSION = 'seller-read-file-1';
/** The reader's reply is cut here. */
export const SELLER_READ_FILE_MAX_OUTPUT_TOKENS = 6_000;

/** The most bytes of a file (the same 5 MiB the price list upload takes). */
export const SELLER_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** The most pixels along one side of a picture. */
export const SELLER_IMAGE_SIDE_MAX = 8_000;
/** The pages one PDF may have (the gateway's request cap). */
export const SELLER_PDF_PAGES_MAX = 10;

export type SellerFileFailure =
  | 'file.too-large'
  | 'file.unsupported-type'
  | 'file.unreadable'
  | 'file.too-many-pages'
  | 'file.image-too-large'
  | 'file.password-protected'
  | 'file.active-content';

export interface InspectedFile {
  readonly mediaType: SellerFileType;
  /** 1 for a picture. */
  readonly pages: number;
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean =>
  bytes.length >= at + signature.length && signature.every((byte, i) => bytes[at + i] === byte);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG = [0xff, 0xd8, 0xff] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP = [0x57, 0x45, 0x42, 0x50] as const;
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

function pngSize(bytes: Uint8Array): [number, number] | null {
  // 8 signature + IHDR chunk (length 4, type 4, width 4, height 4).
  if (bytes.length < 24 || !startsWith(bytes, [0x49, 0x48, 0x44, 0x52], 12)) return null;
  return [u32be(bytes, 16), u32be(bytes, 20)];
}

function jpegSize(bytes: Uint8Array): [number, number] | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Start of frame (not DHT 0xC4, JPG 0xC8, DAC 0xCC): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [u16be(bytes, at + 7), u16be(bytes, at + 5)];
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    at += 2 + u16be(bytes, at + 2);
  }
  return null;
}

function webpSize(bytes: Uint8Array): [number, number] | null {
  if (bytes.length < 30) return null;
  const kind = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (kind === 'VP8X') return [u24le(bytes, 24) + 1, u24le(bytes, 27) + 1];
  if (kind === 'VP8L' && bytes[20] === 0x2f) {
    const bits = u16le(bytes, 21) | (u16le(bytes, 23) << 16);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return [u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff];
  }
  return null;
}

/**
 * PDF names that run, launch or carry something: a file with one is refused. Links (`/URI`) and an
 * open action are in ordinary invoices and are only data to the model, so they are not refused.
 */
const PDF_ACTIVE =
  /\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|RichMedia|XFA|SubmitForm|ImportData)(?![A-Za-z])/;

/**
 * A PDF this check cannot count honestly: objects packed in a compressed stream (`/ObjStm`) or a
 * cross-reference stream hide page objects and active names from a scan of the raw bytes, and a
 * name written with `#xx` escapes (`/J#61vaScript`) hides a name from the pattern above. Such a
 * file is refused rather than guessed at, so a declared page count is never lower than the real one.
 */
const PDF_OPAQUE = /\/ObjStm(?![A-Za-z])|\/XRef(?![A-Za-z])|\/[^\s/<>[\]()%]*#[0-9A-Fa-f]{2}/;

/** Counts the pages of a PDF without opening it: page objects, and the page tree's `/Count`. */
function pdfPages(text: string): number {
  const pageObjects = (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  let counted = 0;
  for (const match of text.matchAll(/\/Count\s+(\d{1,6})(?!\d)/g)) {
    counted = Math.max(counted, Number(match[1]));
  }
  return Math.max(pageObjects, counted);
}

/** Checks a file's bytes: its type, size, and (a PDF) pages and active content. */
export function inspectSellerFile(bytes: Uint8Array): Result<InspectedFile, SellerFileFailure> {
  if (bytes.length === 0) return err('file.unreadable');
  if (bytes.length > SELLER_FILE_MAX_BYTES) return err('file.too-large');

  let size: [number, number] | null;
  let mediaType: SellerFileType;
  if (startsWith(bytes, PNG)) {
    mediaType = 'image/png';
    size = pngSize(bytes);
  } else if (startsWith(bytes, JPEG)) {
    mediaType = 'image/jpeg';
    size = jpegSize(bytes);
  } else if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
    mediaType = 'image/webp';
    size = webpSize(bytes);
  } else if (startsWith(bytes, PDF)) {
    // The header may follow a few bytes of junk in real files, but a file that does not begin
    // with it is not taken as a PDF.
    const text = Buffer.from(bytes).toString('latin1');
    if (/\/Encrypt(?![A-Za-z])/.test(text)) return err('file.password-protected');
    if (PDF_ACTIVE.test(text)) return err('file.active-content');
    if (PDF_OPAQUE.test(text)) return err('file.unreadable');
    const pages = pdfPages(text);
    if (pages < 1) return err('file.unreadable');
    if (pages > SELLER_PDF_PAGES_MAX) return err('file.too-many-pages');
    return ok({ mediaType: 'application/pdf', pages });
  } else {
    return err('file.unsupported-type');
  }
  if (size === null || size[0] < 1 || size[1] < 1) return err('file.unreadable');
  if (size[0] > SELLER_IMAGE_SIDE_MAX || size[1] > SELLER_IMAGE_SIDE_MAX) {
    return err('file.image-too-large');
  }
  return ok({ mediaType, pages: 1 });
}
