import { directionOf } from '@mondapac/ui/format';
import type english from '../../messages/en.json';
import { publicPanelLanguage } from '../../src/i18n/panel-language.ts';
import { MANIFEST_LANGUAGE, webManifest } from '../../src/i18n/web-manifest.ts';

/**
 * The manifest of the installed panel. A browser asks for it without cookies, so the page's link
 * names the language (app/layout.tsx) and only texts anyone may read are used: `panel.` is one of
 * them.
 */
export async function GET(request: Request): Promise<Response> {
  const asked = new URL(request.url).searchParams.get(MANIFEST_LANGUAGE);
  const { locale, messages } = await publicPanelLanguage(asked);
  const app = (messages as typeof english).panel.app;
  return Response.json(
    webManifest({ locale, dir: directionOf(locale), title: app.title, short: app.short }),
    { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' } },
  );
}
