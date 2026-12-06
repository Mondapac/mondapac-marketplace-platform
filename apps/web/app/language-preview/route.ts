import { headers } from 'next/headers';
import { answerPreviewLink, previewRouteDeps } from '../../src/i18n/preview-routes.ts';

export const dynamic = 'force-dynamic';

/**
 * A staff preview link from Settings › Languages (ADR-0057 decision 10): spends the one-time token,
 * sets the preview cookie and sends the browser to `/` without the token.
 */
export async function GET(request: Request) {
  return answerPreviewLink(previewRouteDeps(), await headers(), new URL(request.url));
}
