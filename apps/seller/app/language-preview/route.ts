import { answerPreviewLink } from '@mondapac/panel-server/language-preview';
import { previewHost, previewPost } from '../../src/i18n/preview-routes.ts';

/** A staff preview link from Settings > Languages of the admin panel. */
export async function GET(request: Request): Promise<Response> {
  const host = await previewHost();
  if (host === undefined) return new Response(null, { status: 404 });
  return answerPreviewLink(host, new URL(request.url), previewPost);
}
