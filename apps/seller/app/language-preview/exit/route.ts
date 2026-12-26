import { answerPreviewExit, previewCookieName } from '@mondapac/panel-server/language-preview';
import { cookies } from 'next/headers';
import { previewHost, previewPost } from '../../../src/i18n/preview-routes.ts';

/** The Exit button of the preview bar. */
export async function POST(request: Request): Promise<Response> {
  const host = await previewHost();
  if (host === undefined) return new Response(null, { status: 404 });
  const cookie = (await cookies()).get(previewCookieName(host.marketId))?.value;
  return answerPreviewExit(host, request, cookie, previewPost);
}
