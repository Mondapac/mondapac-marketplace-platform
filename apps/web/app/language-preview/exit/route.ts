import { cookies, headers } from 'next/headers';
import { answerPreviewExit, previewRouteDeps } from '../../../src/i18n/preview-routes.ts';

export const dynamic = 'force-dynamic';

/** Exit on the preview bar: ends the staff preview and drops its cookie. */
export async function POST() {
  const jar = await cookies();
  return answerPreviewExit(previewRouteDeps(), await headers(), (name) => jar.get(name)?.value);
}
