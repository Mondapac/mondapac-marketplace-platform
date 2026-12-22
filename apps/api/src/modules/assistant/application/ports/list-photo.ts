import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ModelRequest } from '../../../../platform/ai/model-provider';
import type { ModelAnswer, RuntimeAvailability } from './assistant-runtime';

/**
 * The model that reads a buyer's photo of a shopping list, through `platform/ai`'s gateway as the
 * `assistant.buyer-read-list` capability (stage 3, ADR-0062; the `vision` task type, no tools).
 * Never called inside a UnitOfWork: the gateway reads its settings and budget in units of its own.
 */
export interface ListPhotoRuntime {
  availability(context: CallContext): Promise<RuntimeAvailability>;
  read(context: CallContext, request: ModelRequest, timeoutMs: number): Promise<ModelAnswer>;
}

export const LIST_PHOTO_RUNTIME = Symbol('ASSISTANT_LIST_PHOTO_RUNTIME');

/** Why a photo was refused before any model call; codes only, never a file name or content. */
export type ListPhotoRefusal =
  | 'file.unsupported-type'
  | 'file.too-large'
  | 'file.too-many-pixels'
  | 'file.too-small'
  | 'file.unreadable'
  | 'file.busy';

/**
 * Decodes a buyer's photo with the upload bounds of the shared image pipeline (type by content:
 * JPEG, PNG or WebP; bounded decode; no animation; orientation applied) and writes it again as one
 * JPEG of at most `LIST_PHOTO_LONGEST_SIDE` px, so no metadata of the upload (EXIF, GPS,
 * ICC, thumbnails) reaches the model. Nothing is stored.
 */
export interface ListPhotoPreparer {
  prepare(bytes: Buffer): Promise<Result<Buffer, ListPhotoRefusal>>;
}

export const LIST_PHOTO_PREPARER = Symbol('ASSISTANT_LIST_PHOTO_PREPARER');
