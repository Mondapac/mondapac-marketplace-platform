// The blog post preview's answer (blog upgrade PR 4.5), checked. Nothing here trusts the API: the
// post goes through the same parser as the public post read, and the picture key and link id are
// checked before they reach a picture URL. No server-only marker: tests import it.
import { isObject } from '../storefront/checks.ts';
import { postAnswerOf, type BlogImageUrl, type BlogPost } from '../blog/blog-model.ts';

const TOKEN = /^mbp1_[A-Za-z0-9_-]{43}$/u;
const IMAGE_KEY = /^mbi1_[A-Za-z0-9_-]{43}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const MARKET_ID = /^[A-Z]{2}$/u;

/** The states a previewed version can be in (the API's version states). */
export const PREVIEW_STATES = [
  'draft',
  'in_review',
  'returned',
  'approved',
  'live',
  'retired',
] as const;
export type PreviewState = (typeof PREVIEW_STATES)[number];

/** A well-formed post preview token, or null. */
export const postPreviewToken = (value: unknown): string | null =>
  typeof value === 'string' && TOKEN.test(value) ? value : null;

export interface PreviewImages {
  readonly previewId: string;
  readonly key: string;
}

export type PostPreviewRead =
  | {
      readonly kind: 'post';
      readonly state: PreviewState;
      readonly versionNo: number;
      readonly post: BlogPost;
      readonly images: PreviewImages | null;
    }
  /** Malformed, unknown, spent or expired, or the admin no longer may: all alike. */
  | { readonly kind: 'ended' }
  | { readonly kind: 'failed' };

function imagesOf(value: unknown): PreviewImages | null {
  if (!isObject(value)) return null;
  const { previewId, key } = value;
  if (typeof previewId !== 'string' || !UUID.test(previewId.toLowerCase())) return null;
  if (typeof key !== 'string' || !IMAGE_KEY.test(key)) return null;
  return { previewId: previewId.toLowerCase(), key };
}

/** What an answer says, checked; `failed` for any shape that is not a post preview. */
export function postPreviewFrom(body: unknown): PostPreviewRead {
  if (!isObject(body)) return { kind: 'failed' };
  const state = PREVIEW_STATES.find((entry) => entry === body.versionState);
  const versionNo = body.versionNo;
  if (state === undefined) return { kind: 'failed' };
  if (typeof versionNo !== 'number' || !Number.isInteger(versionNo) || versionNo < 1) {
    return { kind: 'failed' };
  }
  const answer = postAnswerOf({ kind: 'post', post: body.post });
  if (answer.kind !== 'found') return { kind: 'failed' };
  return { kind: 'post', state, versionNo, post: answer.value, images: imagesOf(body.images) };
}

/**
 * The picture URL builder of a preview: the API's preview picture route
 * (`blog/preview-images/<market>/<link>/<id>/<size>?key=…`), or null when pictures are off. Only
 * checked UUIDs and the checked key reach the URL.
 */
export function previewImageBuilder(
  origin: string | null,
  marketId: string | null,
  images: PreviewImages | null,
): BlogImageUrl | null {
  if (origin === null || marketId === null || images === null || !MARKET_ID.test(marketId)) {
    return null;
  }
  const base = `${origin}/blog/preview-images/${marketId}/${images.previewId}`;
  const query = `?key=${encodeURIComponent(images.key)}`;
  return (imageId, size) =>
    UUID.test(imageId.toLowerCase())
      ? `${base}/${imageId.toLowerCase()}/${size}${query}`
      : undefined;
}
