// A photo of a handwritten shopping list (buyer assistant stage 3, docs/modules/assistant/list-photo.md).
// The browser shrinks the photo to a JPEG first, the API reads its lines (`POST <chatUrl>/list-photos`)
// and keeps nothing; the buyer checks the lines and sends them as one ordinary message, so the
// basket planner of stage 1 does the rest. No photo is kept here either: not in state, storage or a
// preview URL, only the base64 for the one request.

import { isRecord, text } from './card-values.ts';
import {
  PREVIEW_HEADER,
  refusalOf,
  type AssistantRefusal,
  type AssistantSetup,
} from './assistant.ts';

/** The longest side the browser sends (the API scales to the same) and the shortest it takes. */
export const LIST_LONGEST_SIDE = 1568;
export const LIST_MIN_SIDE = 300;
/** A picked file larger than this is not opened (a phone photo is a few MB). */
export const LIST_MAX_PICKED_BYTES = 8 * 1024 * 1024;
/** The API's own cap on the photo it gets (2 MiB): a JPEG at 1568 px is far below it. */
export const LIST_MAX_SEND_BYTES = 2 * 1024 * 1024;
/** Lines a list may have (the basket's limit) and characters one line may have. */
export const LIST_MAX_LINES = 40;
export const LIST_LINE_MAX = 80;
/** The message the checked list becomes: the conversation route takes up to 1000 characters. */
export const LIST_MESSAGE_LIMIT = 1000;
/** The relay gives up at 40 s; the widget waits as long. */
const READ_TIMEOUT_MS = 40_000;
/**
 * Types the browser may be able to draw. HEIC and HEIF open where the browser decodes them (Safari
 * on an iPhone does); elsewhere the drawing fails and the buyer is asked for another photo.
 */
const PICKED_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const QUALITY = 0.85;

export type ShrinkRefusal = 'type' | 'too-large' | 'too-small' | 'unreadable';
export type ShrunkListPhoto =
  | { readonly kind: 'ok'; readonly data: string }
  | { readonly kind: 'refused'; readonly reason: ShrinkRefusal };

/** The pixel size the photo is drawn at: the longest side at most {@link LIST_LONGEST_SIDE}. */
export function listPhotoSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  const scale = longest > LIST_LONGEST_SIDE ? LIST_LONGEST_SIDE / longest : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const comma = url.indexOf(',');
      if (comma < 0) reject(new Error('unreadable'));
      else resolve(url.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('unreadable'));
    reader.readAsDataURL(blob);
  });
}

/**
 * One picked photo made ready to send: drawn on a canvas the way the camera held it and saved again
 * as a JPEG, so no camera or location details leave the phone. An empty type (some phones send
 * none for HEIC) is tried as well; the drawing decides.
 */
export async function shrinkListPhoto(file: File): Promise<ShrunkListPhoto> {
  if (file.type !== '' && !PICKED_TYPES.has(file.type)) return { kind: 'refused', reason: 'type' };
  if (file.size > LIST_MAX_PICKED_BYTES) return { kind: 'refused', reason: 'too-large' };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { kind: 'refused', reason: file.type === '' ? 'type' : 'unreadable' };
  }
  try {
    if (Math.max(bitmap.width, bitmap.height) < LIST_MIN_SIDE)
      return { kind: 'refused', reason: 'too-small' };
    const size = listPhotoSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (context === null) return { kind: 'refused', reason: 'unreadable' };
    // A transparent PNG gets a white page, not a black one.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', QUALITY),
    );
    if (blob === null) return { kind: 'refused', reason: 'unreadable' };
    if (blob.size > LIST_MAX_SEND_BYTES) return { kind: 'refused', reason: 'too-large' };
    return { kind: 'ok', data: await base64Of(blob) };
  } catch {
    return { kind: 'refused', reason: 'unreadable' };
  } finally {
    bitmap.close();
  }
}

/** One line the API read, as the check list shows it. */
export interface ReadLine {
  readonly text: string;
  readonly quantity: number | null;
  readonly unit: string | null;
  /** The reader was not sure of this line: the list marks it. */
  readonly unsure: boolean;
}

export interface ReadList {
  readonly lines: readonly ReadLine[];
  /** The photo held more lines than a list may have: only the first ones were read. */
  readonly truncated: boolean;
}

/** Why a photo gave no list, as the widget words it. */
export type ListPhotoRefusal =
  | AssistantRefusal
  | { readonly kind: 'photo-off' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'file' };

export type ListPhotoResult =
  | { readonly ok: true; readonly list: ReadList }
  | { readonly ok: false; readonly refusal: ListPhotoRefusal };

/** The answer of `POST <chatUrl>/list-photos`, or null when it is not the shape the API sends. */
export function readListOf(data: unknown): ReadList | null {
  if (!isRecord(data) || !Array.isArray(data.items) || typeof data.truncated !== 'boolean')
    return null;
  const lines: ReadLine[] = [];
  for (const raw of (data.items as unknown[]).slice(0, LIST_MAX_LINES)) {
    if (!isRecord(raw)) continue;
    const line = text(raw.text, LIST_LINE_MAX);
    if (line === null) continue;
    const quantity =
      typeof raw.quantity === 'number' &&
      Number.isFinite(raw.quantity) &&
      raw.quantity > 0 &&
      raw.quantity < 1000
        ? raw.quantity
        : null;
    const unit = quantity === null ? null : text(raw.unit, 20);
    lines.push({ text: line, quantity, unit, unsure: raw.confidence !== 'high' });
  }
  return { lines, truncated: data.truncated };
}

/** The refusal a list photo answer stands for. */
export function listPhotoRefusalOf(
  status: number,
  code: unknown,
  retryAfter: string | null,
): ListPhotoRefusal {
  if (code === 'assistant.photo-off') return { kind: 'photo-off' };
  if (code === 'assistant.photo-unreadable') return { kind: 'unreadable' };
  if (code === 'assistant.photo-empty') return { kind: 'empty' };
  if (typeof code === 'string' && code.startsWith('file.') && code !== 'file.busy')
    return { kind: 'file' };
  if (status === 413 || status === 415) return { kind: 'file' };
  return refusalOf(status, code, retryAfter);
}

/** Sends one shrunk photo and reads the lines; a network failure or a strange answer is `error`. */
export async function readListPhoto(
  setup: AssistantSetup,
  data: string,
  visitor: string | null,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  /** An internal preview token, sent as `x-assistant-preview` and nowhere else. */
  preview: string | null = null,
): Promise<ListPhotoResult> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (setup.csrfToken !== null) headers['X-CSRF-Token'] = setup.csrfToken;
  if (preview !== null) headers[PREVIEW_HEADER] = preview;
  try {
    const response = await fetcher(`${setup.chatUrl}/list-photos`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: JSON.stringify(visitor === null ? { data } : { data, visitor }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      let code: unknown;
      try {
        code = ((await response.json()) as { code?: unknown }).code;
      } catch {
        code = undefined;
      }
      return {
        ok: false,
        refusal: listPhotoRefusalOf(response.status, code, response.headers.get('Retry-After')),
      };
    }
    const list = readListOf(await response.json());
    return list === null ? { ok: false, refusal: { kind: 'error' } } : { ok: true, list };
  } catch {
    return { ok: false, refusal: { kind: 'error' } };
  }
}

/** A read line as the buyer sees and edits it: "2 kg rice", or just "rice". */
export function lineText(line: ReadLine): string {
  const amount =
    line.quantity === null ? '' : `${line.quantity}${line.unit === null ? '' : ` ${line.unit}`} `;
  return `${amount}${line.text}`.slice(0, LIST_LINE_MAX + 25);
}

/**
 * The lines the buyer kept, cleaned for the message: trimmed, one space between words, no line
 * breaks, the empty ones and repeats dropped, at most {@link LIST_MAX_LINES}.
 */
export function keptLines(lines: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/[\s;]+/gu, ' ').trim();
    if (line === '' || seen.has(line.toLowerCase())) continue;
    seen.add(line.toLowerCase());
    kept.push(line);
    if (kept.length === LIST_MAX_LINES) break;
  }
  return kept;
}

/** The ordinary message the kept lines become ("{lead} rice; 2 kg flour; milk"). */
export const listMessage = (lead: string, lines: readonly string[]): string =>
  `${lead} ${lines.join('; ')}`;
