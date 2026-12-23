// The blog post preview route's read (blog upgrade PR 4.5). The editor's Preview tab opens
// `/blog-preview?token=…`; this sends the one-time token to the API in a POST body (never in a URL
// the API logs) and gets the version in the public post shape and the key of its pictures. The
// token is spent by that read, so the answer is used for this render only: it is never cached or
// shared, and a reload shows "This preview has ended".
import 'server-only';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { cache } from 'react';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { apiSendWith } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import type { BlogImageUrl } from '../blog/blog-model.ts';
import {
  postPreviewFrom,
  previewImageBuilder,
  type PostPreviewRead,
  type PreviewImages,
} from './preview-model.ts';

/**
 * Spends the token and reads the preview. One read per render (React's request cache), so the
 * page and its metadata never spend it twice.
 */
export const readPostPreview = cache(async (token: string): Promise<PostPreviewRead> => {
  const locale = await getLocale();
  const answer = await apiSendWith<unknown>(
    storefrontApiConfig(),
    await headers(),
    'blog/post-preview',
    { method: 'POST', body: locale === DEFAULT_LOCALE ? { token } : { token, locale } },
  );
  if (answer.kind === 'ok') return postPreviewFrom(answer.body);
  if (answer.kind === 'failed' && answer.code === 'blog.preview-invalid') return { kind: 'ended' };
  // The API is off (sample mode): there is nothing to preview.
  if (answer.kind === 'off') return { kind: 'ended' };
  return { kind: 'failed' };
});

/** The picture builder of this preview: the photo origin, the Market of the host, the key. */
export async function previewImages(images: PreviewImages | null): Promise<BlogImageUrl | null> {
  const config = storefrontApiConfig();
  if (config === null || config.imageOrigin === null) return null;
  const host = storefrontHostFor(config, (await headers()).get('host'));
  return previewImageBuilder(config.imageOrigin, host?.marketId ?? null, images);
}
