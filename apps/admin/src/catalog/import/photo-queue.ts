// The photo step of the admin import (catalog design 14a, photo studio phase 3h): the pictures the
// checked file names are sent one request each to `POST catalog/admin/platform-imports/:id/photos`.
// The server never receives a ZIP; the panel opens it (photo-zip.ts) and sends the pictures. This
// file holds the parts that need no React: how a file name becomes the key the server matches, what a
// picking becomes, and the queue that sends the pictures one at a time and stops when it must.

import { callApi, type ApiFailure } from '../../api/client.ts';
import { prepareImage } from '../../categories/image-prepare.ts';
import { IMPORT_BASE } from './import-types.ts';

/** The most characters of a name the server keeps (the file label limit). */
const NAME_MAX = 80;

/**
 * The key the server matches a photo name by: the last part of a path, cleaned to letters, digits and
 * `. _ ( ) -`, spaces collapsed, cut to 80, lower case. The same cleaning as the server's `photoKeyOf`
 * (`fileLabelOf`), so a name in a ZIP folder and the name in the file are the same key.
 */
export function photoKeyOf(name: string): string {
  const last = name.split(/[\\/]/).at(-1) ?? '';
  const clean = last
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} ._()-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .trim();
  return (clean === '' ? 'import' : clean).toLowerCase();
}

/** One picture the admin chose that the file asks for. */
export interface PhotoItem {
  /** The file name as the device gave it (no folder): sent so the server cleans it itself. */
  readonly name: string;
  /** The key the file's rows list it under. */
  readonly key: string;
  readonly file: File;
}

/** What happened to one picture. */
export type PhotoOutcome =
  /** Kept for the products that list the name. */
  | 'added'
  /** The server says no row lists this name any more. */
  | 'not-named'
  /** The picture was refused: too big, too small, not a readable JPEG, PNG or WebP. */
  | 'refused';

export interface PhotoResult {
  readonly name: string;
  readonly outcome: PhotoOutcome;
  /** The API code behind a refusal, for the words next to it. */
  readonly code: string | null;
}

/** Why the queue stopped before the end. */
export type PhotoStop =
  /** The photo step is over: the file was confirmed or discarded. */
  | { readonly kind: 'closed' }
  /** The import holds as many pictures or bytes as it may. */
  | { readonly kind: 'full' }
  /** The admin may no longer add photos (access changed, session ended). */
  | { readonly kind: 'access' }
  /** The server or the network did not answer; the rest can be tried again. */
  | { readonly kind: 'unavailable' };

/** Extensions the pickers offer; the server decides by the content, not the name. */
export const PHOTO_EXTENSION = /\.(jpe?g|png|webp)$/i;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
/** The most files one picking is asked to hold (the server holds 1,500 pictures an import). */
export const MAX_PICKED_PHOTOS = 2000;

export interface PickedPhotos {
  /** The pictures to send: asked for by the file, the first of each key, at most the limit. */
  readonly items: readonly PhotoItem[];
  /** Files left out because they are not JPEG, PNG or WebP pictures. */
  readonly notPhotos: number;
  /** Pictures left out because the file does not ask for that name. */
  readonly notAsked: number;
  /** Files left out because an earlier file has the same name (matched without case). */
  readonly sameName: number;
  /** Files left out because more than {@link MAX_PICKED_PHOTOS} were picked. */
  readonly overLimit: number;
}

/**
 * A picking as the queue takes it: pictures whose name the file asks for, the first of each key
 * (`A.jpg` and `a.JPG` are one name), at most {@link MAX_PICKED_PHOTOS} looked at. `asked` holds the
 * keys the server listed; a picture it does not list would only be refused, so it is left out and
 * counted instead.
 */
export function pickPhotos(files: Iterable<File>, asked: ReadonlySet<string>): PickedPhotos {
  const items: PhotoItem[] = [];
  const seen = new Set<string>();
  let notPhotos = 0;
  let notAsked = 0;
  let sameName = 0;
  let overLimit = 0;
  let looked = 0;
  for (const file of files) {
    if (!PHOTO_EXTENSION.test(file.name)) {
      notPhotos += 1;
      continue;
    }
    looked += 1;
    if (looked > MAX_PICKED_PHOTOS) {
      overLimit += 1;
      continue;
    }
    const key = photoKeyOf(file.name);
    if (seen.has(key)) {
      sameName += 1;
      continue;
    }
    seen.add(key);
    if (!asked.has(key)) {
      notAsked += 1;
      continue;
    }
    items.push({ name: file.name, key, file });
  }
  return { items, notPhotos, notAsked, sameName, overLimit };
}

const REFUSED_CODES: ReadonlySet<string> = new Set([
  'file.too-large',
  'file.unreadable',
  'file.unsupported-type',
  'file.too-many-pixels',
  'file.too-small',
  'validation.failed',
]);

/** Sorts one refused photo call into a result, or into the reason to stop the queue. */
export function classifyPhotoFailure(
  name: string,
  failure: ApiFailure,
): { readonly result: PhotoResult } | { readonly stop: PhotoStop } {
  const result = (outcome: PhotoOutcome): { readonly result: PhotoResult } => ({
    result: { name, outcome, code: failure.code },
  });
  switch (failure.code) {
    case 'import.photo-not-named':
      return result('not-named');
    case 'import.photos-limit':
      return { stop: { kind: 'full' } };
    case 'import.photos-closed':
    case 'import.not-found':
      return { stop: { kind: 'closed' } };
    case 'access.denied':
    case 'request.csrf':
    case 'session.invalid':
    case 'access.unauthenticated':
      return { stop: { kind: 'access' } };
    default:
      if (REFUSED_CODES.has(failure.code)) return result('refused');
      return { stop: { kind: 'unavailable' } };
  }
}

export interface QueueEnvironment {
  readonly importId: string;
  readonly csrfToken: string;
  /** Called after each photo with the result; the page counts them. */
  readonly onResult: (result: PhotoResult) => void;
  /** True once the admin pressed Stop; checked between photos. */
  readonly cancelled: () => boolean;
}

export interface QueueEnd {
  /** The photos not tried (a stop leaves them for later). */
  readonly remaining: readonly PhotoItem[];
  readonly stop: PhotoStop | null;
}

/**
 * Sends the photos one at a time. A photo the server refuses for its own sake (not named, unreadable,
 * too small) is a result and the queue goes on; a closed step, a full import, a change of access or
 * an unreachable server ends it, with the rest handed back so the admin can go on without picking
 * again.
 */
export async function runPhotoQueue(
  items: readonly PhotoItem[],
  env: QueueEnvironment,
): Promise<QueueEnd> {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined) continue;
    if (env.cancelled()) return { remaining: items.slice(index), stop: null };
    const prepared = await prepareImage(item.file);
    if (prepared.kind === 'refused') {
      env.onResult({
        name: item.name,
        outcome: 'refused',
        code: prepared.reason === 'too-large' ? 'file.too-large' : 'file.unreadable',
      });
      continue;
    }
    const sent = await callApi<unknown>(
      'POST',
      `${IMPORT_BASE}/${env.importId}/photos`,
      { name: item.name, data: prepared.data },
      env.csrfToken,
    );
    if (sent.ok) {
      env.onResult({ name: item.name, outcome: 'added', code: null });
      continue;
    }
    const sorted = classifyPhotoFailure(item.name, sent.failure);
    if ('result' in sorted) {
      env.onResult(sorted.result);
      continue;
    }
    return { remaining: items.slice(index), stop: sorted.stop };
  }
  return { remaining: [], stop: null };
}
